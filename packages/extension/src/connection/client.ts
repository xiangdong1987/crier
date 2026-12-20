import { AUTO_PAIR_PATH, DaemonToExtSchema, PROTOCOL_VERSION, type DaemonToExt, type ExtToDaemon, type StoredTask, type TaskStatus } from '@crier/protocol'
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
/** An image as the daemon sent it: base64 pieces in order (each decodes on its own). */
export type ImageResult = { ok: true; mime: string; chunks: string[] } | { ok: false; error: string }
/** Errors produced locally (not by the daemon); the request may be retried. */
export type DraftDone = Extract<DaemonToExt, { type: 'draft_done' }>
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
  /** HTTP to the local daemon, for pairing without a terminal; without it only codes typed by the human pair. */
  fetch?: (url: string, init: { method: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>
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
  fetchImage(id: string, index: number): Promise<ImageResult>
  /** Ask the daemon to draft a reply with the local AI; resolves once accepted. The result arrives via onDraftDone. */
  draftReply(req: { id: string; sourceUrl: string; author: string; text: string; translatedFrom?: string }): Promise<{ ok: true } | { ok: false; error: string }>
  /** Ask the daemon to take a post apart into the notes folder; resolves once accepted. The result arrives via onDraftDone. */
  analyzePost(req: { id: string; sourceUrl: string; author: string; text: string; stats?: string; translatedFrom?: string }): Promise<{ ok: true } | { ok: false; error: string }>
  /** Ask the daemon to draft a post (base64 JPEG images, at most MAX_POST_IMAGES); resolves once accepted. The result arrives via onDraftDone. */
  draftPost(req: { id: string; notes: string; images: string[] }): Promise<{ ok: true } | { ok: false; error: string }>
  /** Whether the connected daemon announced `feature` in its welcome; false while not connected. */
  supports(feature: string): boolean
  onDraftDone(fn: (m: DraftDone) => void): () => void
  onSnapshot(fn: (tasks: StoredTask[]) => void): () => void
  onState(fn: (s: ConnState) => void): () => void
}

interface Saved {
  key: string
  port: number
}

/** Stored in place of the key after the daemon rejected it, so a restarted worker still reports `bad_key`. */
const BAD_KEY_MARK = { badKey: true }
/** Stored after the human disconnects: no automatic pairing until they pair again by hand. */
const UNPAIRED_MARK = { unpaired: true }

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
  let features = new Set<string>()
  let ws: WebSocketLike | null = null
  let generation = 0
  let connecting: Promise<void> | null = null
  let connectingGen = -1
  let cancelReconnect: (() => void) | null = null
  let queue: Promise<unknown> = Promise.resolve()
  /** `accept` returns 'done' (waiter finished), 'more' (keep waiting) or 'bad' (reply out of step). */
  let waiter: { id?: string; accept(m: DaemonToExt): 'done' | 'more' | 'bad'; fail(error: string): void } | null = null
  const snapshotFns = new Set<(tasks: StoredTask[]) => void>()
  const draftFns = new Set<(m: DraftDone) => void>()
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
    } else if (m.type === 'draft_done') {
      for (const fn of draftFns) fn(m)
    } else if (m.type === 'ack' || m.type === 'error' || m.type === 'image_chunk' || m.type === 'draft_accepted') {
      const w = waiter
      if (!w) return
      const verdict = m.type !== 'error' && w.id !== undefined && m.id !== w.id ? 'bad' : w.accept(m)
      // Out-of-step reply: the pairing of requests and replies can no longer be trusted. Start over.
      if (verdict === 'bad') { if (ws) breakSocket(ws) } else if (verdict === 'done' && waiter === w) waiter = null
    }
  }

  function dropped(sock: WebSocketLike, immediate = false) {
    if (ws !== sock) return
    ws = null
    features = new Set()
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
    features = new Set()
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

  /** Ask a running daemon for a pairing code over HTTP and redeem it; the saved key, or null. */
  async function autoPair(): Promise<Saved | null> {
    if (!d.fetch) return null
    const mark = (await d.storage.get(KEY))[KEY] as { unpaired?: unknown } | undefined
    if (mark?.unpaired === true) return null
    for (const port of PORTS) {
      const abort = new AbortController()
      const cancel = d.setTimer(() => abort.abort(), ATTEMPT_TIMEOUT_MS)
      let code: unknown = null
      try {
        const r = await d.fetch(`http://127.0.0.1:${port}${AUTO_PAIR_PATH}`, { method: 'POST', signal: abort.signal })
        if (r.status === 409) return null // another Crier extension is connected to this daemon
        if (r.ok) code = ((await r.json()) as { code?: unknown }).code
      } catch {
        /* nothing on this port */
      } finally {
        cancel()
      }
      if (typeof code !== 'string') continue
      const p = await probe(port, { type: 'pair', code, extensionId: d.extensionId })
      p?.sock.close()
      if (p?.reply.type !== 'paired') return null
      const saved = { key: p.reply.key, port }
      await d.storage.set({ [KEY]: saved })
      return saved
    }
    return null
  }

  async function doConnect(gen: number): Promise<void> {
    stopReconnect()
    let saved = await load()
    if (gen !== generation) return
    if (!saved) {
      saved = await autoPair()
      if (gen !== generation) return
    }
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
        features = new Set(r.reply.features ?? [])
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
    await d.storage.set({ [KEY]: UNPAIRED_MARK })
    lastError = null
    setState('unpaired')
  }

  /**
   * Send `msg` and feed replies to `accept` until it says done. One request at a time (FIFO);
   * a lost reply times out and drops the socket, since a late reply could be mis-paired with the next request.
   */
  function exchange<T>(msg: ExtToDaemon, accept: (m: DaemonToExt, finish: (v: T) => void) => 'done' | 'more' | 'bad', failed: (error: string) => T, before: ExtToDaemon[] = []): Promise<T> {
    const run = (): Promise<T> =>
      new Promise((resolve) => {
        const sock = ws
        if (!sock || st !== 'connected') {
          resolve(failed('offline'))
          return
        }
        const cancel = d.setTimer(() => {
          if (waiter !== w) return
          waiter = null
          resolve(failed('timeout'))
          breakSocket(sock)
        }, SEND_TIMEOUT_MS)
        const finish = (v: T) => { cancel(); resolve(v) }
        const w = {
          id: 'id' in msg ? msg.id : undefined,
          accept: (m: DaemonToExt) => accept(m, finish),
          fail: (error: string) => finish(failed(error)),
        }
        waiter = w
        try {
          for (const b of before) sock.send(JSON.stringify(b))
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

  function send(msg: ExtToDaemon): Promise<SendResult> {
    return exchange<SendResult>(msg, (m, finish) => {
      if (m.type === 'ack') finish({ ok: true, status: m.status })
      else if (m.type === 'error') finish({ ok: false, error: m.message })
      else return 'bad'
      return 'done'
    }, (error) => ({ ok: false, error }))
  }

  function fetchImage(id: string, index: number): Promise<ImageResult> {
    const chunks: string[] = []
    let mime = ''
    return exchange<ImageResult>({ type: 'image', id, index }, (m, finish) => {
      if (m.type === 'error') { finish({ ok: false, error: m.message }); return 'done' }
      if (m.type !== 'image_chunk' || m.index !== index || m.seq !== chunks.length || (mime && m.mime !== mime)) return 'bad'
      mime = m.mime
      chunks.push(m.data)
      if (!m.last) return 'more'
      finish({ ok: true, mime, chunks })
      return 'done'
    }, (error) => ({ ok: false, error }))
  }

  function draftReply(req: { id: string; sourceUrl: string; author: string; text: string; translatedFrom?: string }): Promise<{ ok: true } | { ok: false; error: string }> {
    return exchange<{ ok: true } | { ok: false; error: string }>({ type: 'draft_reply', channel: 'x', ...req }, (m, finish) => {
      if (m.type === 'draft_accepted') finish({ ok: true })
      else if (m.type === 'error') finish({ ok: false, error: m.message })
      else return 'bad'
      return 'done'
    }, (error) => ({ ok: false, error }))
  }

  function analyzePost(req: { id: string; sourceUrl: string; author: string; text: string; stats?: string; translatedFrom?: string }): Promise<{ ok: true } | { ok: false; error: string }> {
    return exchange<{ ok: true } | { ok: false; error: string }>({ type: 'analyze_post', channel: 'x', ...req }, (m, finish) => {
      if (m.type === 'draft_accepted') finish({ ok: true })
      else if (m.type === 'error') finish({ ok: false, error: m.message })
      else return 'bad'
      return 'done'
    }, (error) => ({ ok: false, error }))
  }

  function draftPost(req: { id: string; notes: string; images: string[] }): Promise<{ ok: true } | { ok: false; error: string }> {
    const images: ExtToDaemon[] = req.images.map((data, index) => ({ type: 'draft_post_image', id: req.id, index, mediaType: 'image/jpeg', data }))
    return exchange<{ ok: true } | { ok: false; error: string }>({ type: 'draft_post', id: req.id, channel: 'x', notes: req.notes, imageCount: req.images.length }, (m, finish) => {
      if (m.type === 'draft_accepted') finish({ ok: true })
      else if (m.type === 'error') finish({ ok: false, error: m.message })
      else return 'bad'
      return 'done'
    }, (error) => ({ ok: false, error }), images)
  }

  return {
    state: () => st,
    lastError: () => lastError,
    connect,
    pair,
    unpair,
    send,
    fetchImage,
    draftReply,
    analyzePost,
    draftPost,
    supports: (feature) => st === 'connected' && features.has(feature),
    onDraftDone(fn) {
      draftFns.add(fn)
      return () => draftFns.delete(fn)
    },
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
