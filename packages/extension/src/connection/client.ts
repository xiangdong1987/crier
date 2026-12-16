import { DaemonToExtSchema, PROTOCOL_VERSION, type DaemonToExt, type ExtToDaemon, type StoredTask, type TaskStatus } from '@crier/protocol'
import type { StorageArea } from '../background/storage'

export const PORTS = Array.from({ length: 10 }, (_, i) => 47621 + i)
export const RECONNECT_MS = 30_000
const ATTEMPT_TIMEOUT_MS = 5_000
const SEND_TIMEOUT_MS = 15_000
const KEY = 'daemon'

export type ConnState = 'unpaired' | 'connecting' | 'connected' | 'offline' | 'bad_key'
/** Why the connection is offline although a daemon answered. */
export type ConnError = 'version_mismatch'
export type SendResult = { ok: true; status: TaskStatus } | { ok: false; error: string }
/** Errors produced locally (not by the daemon); the request may be retried. */
export const TRANSIENT_ERRORS = new Set(['offline', 'timeout', 'disconnected'])

/** The subset of the browser WebSocket the client uses. */
export interface WebSocketLike {
  readonly readyState: number
  onopen: (() => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: (() => void) | null
  onerror: (() => void) | null
  send(data: string): void
  close(): void
}

export interface ConnectionDeps {
  storage: StorageArea
  WebSocketImpl: new (url: string) => WebSocketLike
  extensionId: string
  /** Schedule `fn` after `ms`; returns a cancel function. */
  setTimer(fn: () => void, ms: number): () => void
}

export interface DaemonConnection {
  state(): ConnState
  /** Set while offline because the daemon speaks another protocol version; null otherwise. */
  lastError(): ConnError | null
  /** Connect with the saved key if not connected yet. Resolves when the attempt settles. */
  connect(): Promise<void>
  pair(code: string): Promise<{ ok: boolean; error?: string }>
  unpair(): Promise<void>
  send(msg: ExtToDaemon): Promise<SendResult>
  onSnapshot(fn: (tasks: StoredTask[]) => void): () => void
  onState(fn: (s: ConnState) => void): () => void
}

interface Saved {
  key: string
  port: number
}

/** Stored in place of the key after the daemon rejected it, so a restarted worker still reports `bad_key`. */
const BAD_KEY_MARK = { badKey: true }

interface Probe {
  sock: WebSocketLike
  reply: DaemonToExt
  /** Messages that arrived after `reply`, before the socket was adopted. */
  buffer: DaemonToExt[]
}

function parse(data: unknown): DaemonToExt | null {
  try {
    const r = DaemonToExtSchema.safeParse(JSON.parse(String(data)))
    return r.success ? r.data : null
  } catch {
    return null
  }
}

export function createDaemonConnection(d: ConnectionDeps): DaemonConnection {
  let st: ConnState = 'connecting'
  let lastError: ConnError | null = null
  let ws: WebSocketLike | null = null
  let generation = 0
  let connecting: Promise<void> | null = null
  let connectingGen = -1
  let cancelReconnect: (() => void) | null = null
  let queue: Promise<unknown> = Promise.resolve()
  let waiter: { id?: string; reply(m: DaemonToExt): void; fail(error: string): void } | null = null
  const snapshotFns = new Set<(tasks: StoredTask[]) => void>()
  const stateFns = new Set<(s: ConnState) => void>()

  function setState(s: ConnState) {
    if (s === st) return
    st = s
    for (const fn of stateFns) fn(s)
  }

  async function load(): Promise<Saved | null> {
    const v = (await d.storage.get(KEY))[KEY] as Partial<Saved> | undefined
    return v && typeof v.key === 'string' && v.key && typeof v.port === 'number' ? { key: v.key, port: v.port } : null
  }

  const portOrder = (first?: number) =>
    first !== undefined && PORTS.includes(first) ? [first, ...PORTS.filter((p) => p !== first)] : PORTS

  /** Open a socket on `port`, send `first`, and resolve with its first valid reply; null if the port does not answer. */
  function probe(port: number, first: ExtToDaemon): Promise<Probe | null> {
    return new Promise((resolve) => {
      let sock: WebSocketLike
      try {
        sock = new d.WebSocketImpl(`ws://127.0.0.1:${port}/ext`)
      } catch {
        resolve(null)
        return
      }
      let result: Probe | null = null
      let done = false
      const finish = (r: Probe | null) => {
        if (done) return
        done = true
        cancel()
        if (!r) {
          sock.onopen = sock.onclose = sock.onerror = sock.onmessage = null
          sock.close()
        }
        resolve(r)
      }
      const cancel = d.setTimer(() => finish(null), ATTEMPT_TIMEOUT_MS)
      sock.onopen = () => sock.send(JSON.stringify(first))
      sock.onmessage = (ev) => {
        const m = parse(ev.data)
        if (!m || m.type === 'ping') return
        if (result) result.buffer.push(m)
        else finish((result = { sock, reply: m, buffer: [] }))
      }
      sock.onerror = () => finish(null)
      sock.onclose = () => finish(null)
    })
  }

  function scheduleReconnect() {
    if (cancelReconnect) return
    cancelReconnect = d.setTimer(() => {
      cancelReconnect = null
      void connect()
    }, RECONNECT_MS)
  }

  function stopReconnect() {
    cancelReconnect?.()
    cancelReconnect = null
  }

  function failWaiter(error: string) {
    const w = waiter
    waiter = null
    w?.fail(error)
  }

  function handle(m: DaemonToExt) {
    if (m.type === 'snapshot') {
      for (const fn of snapshotFns) fn(m.tasks)
    } else if (m.type === 'ack' || m.type === 'error') {
      const w = waiter
      if (!w) return
      if (m.type === 'ack' && w.id !== undefined && m.id !== w.id) {
        // Out-of-step reply: the pairing of requests and replies can no longer be trusted. Start over.
        if (ws) breakSocket(ws)
        return
      }
      waiter = null
      w.reply(m)
    }
  }

  function dropped(sock: WebSocketLike, immediate = false) {
    if (ws !== sock) return
    ws = null
    failWaiter('disconnected')
    setState('offline')
    if (immediate) void connect().catch(() => {})
    else scheduleReconnect()
  }

  /** Close a socket we no longer trust and reconnect right away. */
  function breakSocket(sock: WebSocketLike) {
    sock.onclose = sock.onerror = sock.onmessage = null
    sock.close()
    dropped(sock, true)
  }

  function adopt(p: Probe) {
    const sock = p.sock
    ws = sock
    sock.onmessage = (ev) => {
      const m = parse(ev.data)
      if (m) handle(m)
    }
    sock.onclose = () => dropped(sock)
    sock.onerror = () => {}
    setState('connected')
    for (const m of p.buffer.splice(0)) handle(m)
    if (sock.readyState >= 2) dropped(sock)
  }

  function closeCurrent() {
    const sock = ws
    ws = null
    failWaiter('disconnected')
    if (sock) {
      sock.onclose = sock.onerror = sock.onmessage = null
      sock.close()
    }
  }

  async function badKeyMarked(): Promise<boolean> {
    const v = (await d.storage.get(KEY))[KEY] as { badKey?: unknown } | undefined
    return v?.badKey === true
  }

  async function doConnect(gen: number): Promise<void> {
    stopReconnect()
    const saved = await load()
    if (gen !== generation) return
    if (!saved) {
      const bad = await badKeyMarked()
      if (gen === generation) setState(bad ? 'bad_key' : 'unpaired')
      return
    }
    setState('connecting')
    for (const port of portOrder(saved.port)) {
      const r = await probe(port, { type: 'hello', key: saved.key })
      if (gen !== generation) {
        r?.sock.close()
        return
      }
      if (!r) continue
      if (r.reply.type === 'welcome' && r.reply.protocolVersion !== PROTOCOL_VERSION) {
        // A crier-mcp built from another version: do not trust its messages; retry later (after a rebuild).
        r.sock.onopen = r.sock.onclose = r.sock.onerror = r.sock.onmessage = null
        r.sock.close()
        lastError = 'version_mismatch'
        setState('offline')
        scheduleReconnect()
        return
      }
      if (r.reply.type === 'welcome') {
        lastError = null
        adopt(r)
        if (port !== saved.port) await d.storage.set({ [KEY]: { ...saved, port } })
        return
      }
      r.sock.close()
      if (r.reply.type === 'error' && r.reply.code === 'bad_key') {
        await d.storage.set({ [KEY]: BAD_KEY_MARK })
        setState('bad_key')
        return
      }
    }
    setState('offline')
    scheduleReconnect()
  }

  function connect(): Promise<void> {
    if (connecting && connectingGen === generation) return connecting
    if (ws) return Promise.resolve()
    const gen = generation
    const p = (connecting ?? Promise.resolve()).then(() => (ws || gen !== generation ? undefined : doConnect(gen)))
    connecting = p
    connectingGen = gen
    void p.finally(() => {
      if (connecting === p) connecting = null
    })
    return p
  }

  async function pair(code: string): Promise<{ ok: boolean; error?: string }> {
    const saved = await load()
    for (const port of portOrder(saved?.port)) {
      const r = await probe(port, { type: 'pair', code, extensionId: d.extensionId })
      if (!r) continue
      r.sock.close()
      if (r.reply.type === 'paired') {
        generation++
        stopReconnect()
        closeCurrent()
        await d.storage.set({ [KEY]: { key: r.reply.key, port } })
        await connect()
        return { ok: true }
      }
      if (r.reply.type === 'error') {
        if (st !== 'connected' && st !== 'bad_key' && !saved) setState('unpaired')
        return { ok: false, error: r.reply.code === 'bad_code' ? 'bad_code' : r.reply.message }
      }
    }
    if (!saved && st !== 'bad_key') setState('unpaired')
    return { ok: false, error: 'offline' }
  }

  async function unpair(): Promise<void> {
    generation++
    stopReconnect()
    closeCurrent()
    await d.storage.remove(KEY)
    lastError = null
    setState('unpaired')
  }

  function send(msg: ExtToDaemon): Promise<SendResult> {
    const run = (): Promise<SendResult> =>
      new Promise((resolve) => {
        const sock = ws
        if (!sock || st !== 'connected') {
          resolve({ ok: false, error: 'offline' })
          return
        }
        const cancel = d.setTimer(() => {
          if (waiter !== w) return
          waiter = null
          resolve({ ok: false, error: 'timeout' })
          breakSocket(sock) // a reply may still arrive late; start over rather than mis-pair it with the next request
        }, SEND_TIMEOUT_MS)
        const w = {
          id: 'id' in msg ? msg.id : undefined,
          reply(m: DaemonToExt) {
            cancel()
            if (m.type === 'ack') resolve({ ok: true, status: m.status })
            else resolve({ ok: false, error: m.type === 'error' ? m.message : 'unexpected reply' })
          },
          fail(error: string) {
            cancel()
            resolve({ ok: false, error })
          },
        }
        waiter = w
        try {
          sock.send(JSON.stringify(msg))
        } catch {
          waiter = null
          w.fail('disconnected')
        }
      })
    const p = queue.then(run, run)
    queue = p
    return p
  }

  return {
    state: () => st,
    lastError: () => lastError,
    connect,
    pair,
    unpair,
    send,
    onSnapshot(fn) {
      snapshotFns.add(fn)
      return () => snapshotFns.delete(fn)
    },
    onState(fn) {
      stateFns.add(fn)
      return () => stateFns.delete(fn)
    },
  }
}
