import { beforeEach, describe, expect, it } from 'vitest'
import { PROTOCOL_VERSION, type StoredTask } from '@crier/protocol'
import { memoryArea } from '../background/testing'
import { createDaemonConnection, PORTS, RECONNECT_MS, type WebSocketLike } from './client'

const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop'

const stored = (id: string, status: StoredTask['status'] = 'pending'): StoredTask => ({
  id, agent: 'Claude Code', channel: 'x', kind: 'original', body: `body ${id}`, title: null, community: null,
  sourceUrl: null, sourceSummary: null, reason: null, externalId: null, status,
  createdAt: '2026-12-16T00:00:00.000Z', updatedAt: '2026-12-16T00:00:00.000Z', expiresAt: '2030-01-01T00:00:00.000Z',
  postedUrl: null, postedAt: null, finalBody: null, finalTitle: null, skipReason: null, imageCount: 0,
})

/** A fake daemon listening on one port; every other port refuses the connection. */
class FakeDaemon {
  port: number | null = PORTS[0]
  key = 'k'.repeat(64)
  code = '123456'
  tasks: StoredTask[] = [stored('a')]
  sockets: FakeWS[] = []
  received: unknown[] = []
  /** When false, action messages get no reply (to test timeouts). */
  replies = true
  protocolVersion = PROTOCOL_VERSION
  features: string[] | undefined = undefined

  get live() { return this.sockets.filter((s) => s.readyState === 1) }
}

let daemon: FakeDaemon

class FakeWS implements WebSocketLike {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(public url: string) {
    daemon.sockets.push(this)
    const port = Number(new URL(url).port)
    queueMicrotask(() => {
      if (port !== daemon.port) { this.readyState = 3; this.onerror?.(); this.onclose?.(); return }
      this.readyState = 1
      this.onopen?.()
    })
  }
  send(data: string) {
    const m = JSON.parse(data)
    daemon.received.push(m)
    queueMicrotask(() => this.respond(m))
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    queueMicrotask(() => this.onclose?.())
  }
  push(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }) }
  serverClose() { this.readyState = 3; this.onclose?.() }
  private respond(m: { type: string; key?: string; code?: string; id?: string }) {
    switch (m.type) {
      case 'hello':
        if (m.key !== daemon.key) { this.push({ type: 'error', code: 'bad_key', message: 'key rejected' }); this.serverClose(); return }
        this.push({ type: 'welcome', protocolVersion: daemon.protocolVersion, ...(daemon.features ? { features: daemon.features } : {}) })
        this.push({ type: 'snapshot', tasks: daemon.tasks })
        return
      case 'pair':
        if (m.code !== daemon.code) { this.push({ type: 'error', code: 'bad_code', message: 'wrong' }); this.serverClose(); return }
        this.push({ type: 'paired', key: daemon.key })
        this.serverClose()
        return
      case 'image':
        if (!daemon.replies) return
        if (m.id === 'missing') { this.push({ type: 'error', code: 'bad_request', message: 'unknown task missing' }); return }
        this.push({ type: 'snapshot', tasks: daemon.tasks })
        this.push({ type: 'image_chunk', id: m.id, index: 0, seq: 0, last: false, mime: 'image/png', data: 'AAEC' })
        this.push({ type: 'ping' })
        this.push({ type: 'image_chunk', id: m.id, index: 0, seq: 1, last: true, mime: 'image/png', data: 'AwQ=' })
        return
      case 'draft_reply':
        if (!daemon.replies) return
        if (m.id === 'busy') { this.push({ type: 'error', code: 'bad_request', message: 'already drafting a reply to this post' }); return }
        this.push({ type: 'draft_accepted', id: m.id })
        return
      case 'draft_post_image':
        return
      case 'analyze_post':
        if (!daemon.replies) return
        this.push({ type: 'draft_accepted', id: m.id })
        return
      case 'draft_post':
        if (!daemon.replies) return
        if (m.id === 'busy') { this.push({ type: 'error', code: 'bad_request', message: 'already drafting a post' }); return }
        this.push({ type: 'draft_accepted', id: m.id })
        return
      default:
        if (!daemon.replies) return
        if (m.id === 'missing') this.push({ type: 'error', code: 'bad_request', message: 'unknown task missing' })
        else this.push({ type: 'ack', id: m.id, status: m.type === 'open' ? 'opened' : 'skipped' })
    }
  }
}

function timers() {
  let seq = 0
  const list = new Map<number, { fn: () => void; ms: number }>()
  return {
    setTimer(fn: () => void, ms: number) {
      const id = ++seq
      list.set(id, { fn, ms })
      return () => void list.delete(id)
    },
    /** Fire every pending timer of exactly `ms`. */
    fire(ms: number) {
      for (const [id, t] of [...list]) if (t.ms === ms) { list.delete(id); t.fn() }
    },
    has(ms: number) { return [...list.values()].some((t) => t.ms === ms) },
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

function setup(area = memoryArea()) {
  const t = timers()
  const conn = createDaemonConnection({
    storage: area, WebSocketImpl: FakeWS, extensionId: EXT_ID, setTimer: t.setTimer,
  })
  const snapshots: StoredTask[][] = []
  const states: string[] = []
  conn.onSnapshot((s) => snapshots.push(s))
  conn.onState((s) => states.push(s))
  return { conn, area, t, snapshots, states }
}

beforeEach(() => {
  daemon = new FakeDaemon()
})

describe('daemon connection', () => {
  it('stays unpaired without a stored key', async () => {
    const s = setup()
    await s.conn.connect()
    expect(s.conn.state()).toBe('unpaired')
    expect(daemon.sockets).toHaveLength(0)
  })

  it('pairing tries ports in order, saves key + port, then connects with hello', async () => {
    daemon.port = PORTS[2]
    const s = setup()
    const r = await s.conn.pair('123456')
    expect(r).toEqual({ ok: true })
    expect(daemon.received[0]).toEqual({ type: 'pair', code: '123456', extensionId: EXT_ID })
    expect((await s.area.get('daemon')).daemon).toEqual({ key: daemon.key, port: PORTS[2] })
    expect(s.conn.state()).toBe('connected')
    expect(daemon.received.at(-1)).toEqual({ type: 'hello', key: daemon.key })
    expect(daemon.sockets.map((w) => Number(new URL(w.url).port)).slice(0, 3)).toEqual([PORTS[0], PORTS[1], PORTS[2]])
    expect(daemon.sockets[0].url).toBe(`ws://127.0.0.1:${PORTS[0]}/ext`)
    await flush()
    expect(s.snapshots.at(-1)?.map((x) => x.id)).toEqual(['a'])
  })

  it('a wrong pairing code reports bad_code and stays unpaired', async () => {
    const s = setup()
    expect(await s.conn.pair('000000')).toEqual({ ok: false, error: 'bad_code' })
    expect(s.conn.state()).toBe('unpaired')
    expect((await s.area.get('daemon')).daemon).toBeUndefined()
  })

  it('pairing with no daemon running reports offline', async () => {
    daemon.port = null
    const s = setup()
    expect(await s.conn.pair('123456')).toEqual({ ok: false, error: 'offline' })
    expect(daemon.sockets).toHaveLength(PORTS.length)
  })

  it('next start connects with hello using the saved key, trying the last good port first', async () => {
    daemon.port = PORTS[3]
    const area = memoryArea()
    await area.set({ daemon: { key: daemon.key, port: PORTS[3] } })
    const s = setup(area)
    await s.conn.connect()
    expect(s.conn.state()).toBe('connected')
    expect(daemon.sockets).toHaveLength(1)
    expect(daemon.received).toEqual([{ type: 'hello', key: daemon.key }])
    expect(s.states).toEqual(['connected'])
  })

  it('bad_key clears the key and reports bad_key, also after a restart, until paired again or unpaired', async () => {
    const area = memoryArea()
    await area.set({ daemon: { key: 'stale', port: PORTS[0] } })
    const s = setup(area)
    await s.conn.connect()
    expect(s.conn.state()).toBe('bad_key')
    expect(JSON.stringify((await area.get('daemon')).daemon ?? {})).not.toContain('stale')
    expect(s.t.has(RECONNECT_MS)).toBe(false)
    // A restarted worker still knows the pairing went bad.
    const s2 = setup(area)
    await s2.conn.connect()
    expect(s2.conn.state()).toBe('bad_key')
    // A wrong code keeps the bad_key state; a good one connects.
    expect(await s2.conn.pair('000000')).toEqual({ ok: false, error: 'bad_code' })
    expect(s2.conn.state()).toBe('bad_key')
    expect(await s2.conn.pair('123456')).toEqual({ ok: true })
    expect(s2.conn.state()).toBe('connected')
  })

  it('unpair after bad_key goes back to unpaired', async () => {
    const area = memoryArea()
    await area.set({ daemon: { key: 'stale', port: PORTS[0] } })
    const s = setup(area)
    await s.conn.connect()
    await s.conn.unpair()
    expect(s.conn.state()).toBe('unpaired')
    const s2 = setup(area)
    await s2.conn.connect()
    expect(s2.conn.state()).toBe('unpaired')
  })

  it('a daemon speaking another protocol version is treated as offline with a version_mismatch error', async () => {
    const area = memoryArea()
    await area.set({ daemon: { key: daemon.key, port: PORTS[0] } })
    daemon.protocolVersion = PROTOCOL_VERSION + 1
    const s = setup(area)
    await s.conn.connect()
    await flush()
    expect(s.conn.state()).toBe('offline')
    expect(s.conn.lastError()).toBe('version_mismatch')
    expect(s.snapshots).toEqual([])
    expect(daemon.live).toHaveLength(0)
    expect(s.t.has(RECONNECT_MS)).toBe(true)
    daemon.protocolVersion = PROTOCOL_VERSION
    s.t.fire(RECONNECT_MS)
    await flush()
    expect(s.conn.state()).toBe('connected')
    expect(s.conn.lastError()).toBeNull()
  })

  it('no daemon -> offline, retries after 30 s; a dropped connection also retries after 30 s', async () => {
    const area = memoryArea()
    await area.set({ daemon: { key: daemon.key, port: PORTS[0] } })
    const port = daemon.port
    daemon.port = null
    const s = setup(area)
    await s.conn.connect()
    expect(s.conn.state()).toBe('offline')
    expect(s.t.has(RECONNECT_MS)).toBe(true)
    daemon.port = port
    s.t.fire(RECONNECT_MS)
    await flush()
    expect(s.conn.state()).toBe('connected')

    daemon.live[0].serverClose()
    expect(s.conn.state()).toBe('offline')
    const before = daemon.sockets.length
    await flush()
    expect(daemon.sockets).toHaveLength(before) // waits, does not hammer
    s.t.fire(RECONNECT_MS)
    await flush()
    expect(s.conn.state()).toBe('connected')
  })

  it('every later snapshot is delivered; invalid messages are ignored', async () => {
    const area = memoryArea()
    await area.set({ daemon: { key: daemon.key, port: PORTS[0] } })
    const s = setup(area)
    await s.conn.connect()
    await flush()
    const ws = daemon.live[0]
    ws.push({ type: 'snapshot', tasks: [{ id: 'broken' }] })
    ws.onmessage?.({ data: 'not json' })
    ws.push({ type: 'ping' })
    ws.push({ type: 'snapshot', tasks: [stored('a'), stored('b')] })
    expect(s.snapshots.map((x) => x.map((t) => t.id))).toEqual([['a'], ['a', 'b']])
  })

  it('send returns the ack status, or the daemon error; actions are serialized', async () => {
    const area = memoryArea()
    await area.set({ daemon: { key: daemon.key, port: PORTS[0] } })
    const s = setup(area)
    await s.conn.connect()
    const [a, b] = await Promise.all([
      s.conn.send({ type: 'open', id: 'a' }),
      s.conn.send({ type: 'skip', id: 'missing', reason: 'no' }),
    ])
    expect(a).toEqual({ ok: true, status: 'opened' })
    expect(b).toEqual({ ok: false, error: 'unknown task missing' })
  })

  it('send while not connected fails fast; a lost reply times out and drops the socket', async () => {
    const s = setup()
    expect(await s.conn.send({ type: 'open', id: 'a' })).toEqual({ ok: false, error: 'offline' })

    await s.area.set({ daemon: { key: daemon.key, port: PORTS[0] } })
    await s.conn.connect()
    daemon.replies = false
    const p = s.conn.send({ type: 'open', id: 'a' })
    await flush()
    s.t.fire(15_000)
    expect(await p).toEqual({ ok: false, error: 'timeout' })
    expect(s.conn.state()).toBe('offline')
    await flush()
    // reconnects right away instead of waiting 30 s
    expect(s.conn.state()).toBe('connected')
    daemon.replies = true
    expect(await s.conn.send({ type: 'open', id: 'a' })).toEqual({ ok: true, status: 'opened' })
  })

  async function connected() {
    const area = memoryArea()
    await area.set({ daemon: { key: daemon.key, port: PORTS[0] } })
    const s = setup(area)
    await s.conn.connect()
    await flush()
    return s
  }

  it('a socket dropping while an action is in flight fails it as disconnected; the next send works after reconnect', async () => {
    const s = await connected()
    daemon.replies = false
    const p = s.conn.send({ type: 'open', id: 'a' })
    await flush()
    daemon.live[0].serverClose()
    expect(await p).toEqual({ ok: false, error: 'disconnected' })
    expect(await s.conn.send({ type: 'open', id: 'a' })).toEqual({ ok: false, error: 'offline' })
    s.t.fire(RECONNECT_MS)
    await flush()
    daemon.replies = true
    expect(await s.conn.send({ type: 'open', id: 'a' })).toEqual({ ok: true, status: 'opened' })
  })

  it('a snapshot and a ping arriving between a send and its ack do not resolve the waiter', async () => {
    const s = await connected()
    daemon.replies = false
    let settled = false
    const p = s.conn.send({ type: 'open', id: 'a' }).then((r) => { settled = true; return r })
    await flush()
    const ws = daemon.live[0]
    ws.push({ type: 'snapshot', tasks: [stored('a'), stored('b')] })
    ws.push({ type: 'ping' })
    await flush()
    expect(settled).toBe(false)
    expect(s.snapshots.at(-1)).toHaveLength(2)
    ws.push({ type: 'ack', id: 'a', status: 'opened' })
    expect(await p).toEqual({ ok: true, status: 'opened' })
  })

  it('an ack for a different task id breaks the connection instead of resolving the waiter', async () => {
    const s = await connected()
    daemon.replies = false
    const p = s.conn.send({ type: 'open', id: 'a' })
    await flush()
    daemon.live[0].push({ type: 'ack', id: 'other', status: 'opened' })
    expect(await p).toEqual({ ok: false, error: 'disconnected' })
    expect(daemon.live).toHaveLength(0)
    await flush()
    expect(s.conn.state()).toBe('connected') // reconnected immediately
  })

  it('fetchImage collects the chunks in order; a daemon error is returned; it queues behind actions', async () => {
    const s = await connected()
    const [a, img, bad] = await Promise.all([
      s.conn.send({ type: 'open', id: 'a' }),
      s.conn.fetchImage('a', 0),
      s.conn.fetchImage('missing', 0),
    ])
    expect(a).toEqual({ ok: true, status: 'opened' })
    expect(img).toEqual({ ok: true, mime: 'image/png', chunks: ['AAEC', 'AwQ='] })
    expect(bad).toEqual({ ok: false, error: 'unknown task missing' })
  })

  it('an out-of-order or foreign image chunk breaks the connection', async () => {
    const s = await connected()
    daemon.replies = false
    const p = s.conn.fetchImage('a', 0)
    await flush()
    daemon.live[0].push({ type: 'image_chunk', id: 'a', index: 0, seq: 1, last: true, mime: 'image/png', data: 'AA==' })
    expect(await p).toEqual({ ok: false, error: 'disconnected' })
    expect(daemon.live).toHaveLength(0)
  })

  it('an image chunk arriving while an action waits breaks the connection', async () => {
    const s = await connected()
    daemon.replies = false
    const p = s.conn.send({ type: 'open', id: 'a' })
    await flush()
    daemon.live[0].push({ type: 'image_chunk', id: 'a', index: 0, seq: 0, last: true, mime: 'image/png', data: 'AA==' })
    expect(await p).toEqual({ ok: false, error: 'disconnected' })
  })

  it('analyzePost sends analyze_post and resolves on draft_accepted', async () => {
    const s = await connected()
    const req = { sourceUrl: 'https://x.com/b/status/1', author: 'b', text: 't', stats: '9 likes' }
    expect(await s.conn.analyzePost({ id: 'a1', ...req })).toEqual({ ok: true })
    expect(daemon.received.at(-1)).toEqual({ type: 'analyze_post', channel: 'x', id: 'a1', ...req })
  })

  it('draftReply resolves on draft_accepted or returns the daemon error', async () => {
    const s = await connected()
    const req = { sourceUrl: 'https://x.com/b/status/1', author: 'b', text: 't' }
    expect(await s.conn.draftReply({ id: 'r1', ...req })).toEqual({ ok: true })
    expect(daemon.received.at(-1)).toEqual({ type: 'draft_reply', channel: 'x', id: 'r1', ...req })
    expect(await s.conn.draftReply({ id: 'busy', ...req })).toEqual({ ok: false, error: 'already drafting a reply to this post' })
    await s.conn.draftReply({ id: 'r2', ...req, translatedFrom: '翻译自 日语' })
    expect(daemon.received.at(-1)).toMatchObject({ type: 'draft_reply', id: 'r2', translatedFrom: '翻译自 日语' })
  })

  it('supports() reflects welcome.features, false offline, and resets on reconnect', async () => {
    daemon.features = ['draft_post']
    const s = await connected()
    expect(s.conn.supports('draft_post')).toBe(true)
    expect(s.conn.supports('other')).toBe(false)
    daemon.features = undefined
    daemon.live[0].serverClose()
    expect(s.conn.supports('draft_post')).toBe(false)
    s.t.fire(RECONNECT_MS)
    await flush()
    expect(s.conn.state()).toBe('connected')
    expect(s.conn.supports('draft_post')).toBe(false)
  })

  it('draftPost sends each image then draft_post, resolving on draft_accepted or the daemon error', async () => {
    const s = await connected()
    expect(await s.conn.draftPost({ id: 'p1', notes: 'n', images: ['AAA', 'BBB'] })).toEqual({ ok: true })
    expect(daemon.received.slice(-3)).toEqual([
      { type: 'draft_post_image', id: 'p1', index: 0, mediaType: 'image/jpeg', data: 'AAA' },
      { type: 'draft_post_image', id: 'p1', index: 1, mediaType: 'image/jpeg', data: 'BBB' },
      { type: 'draft_post', id: 'p1', channel: 'x', notes: 'n', imageCount: 2 },
    ])
    expect(await s.conn.draftPost({ id: 'busy', notes: 'n', images: [] })).toEqual({ ok: false, error: 'already drafting a post' })
  })

  it('draftPost while offline fails fast without sending', async () => {
    const s = setup()
    expect(await s.conn.draftPost({ id: 'p', notes: 'n', images: ['A'] })).toEqual({ ok: false, error: 'offline' })
    expect(daemon.received).toEqual([])
  })

  it('draft_done goes to its listeners and does not disturb a request in flight', async () => {
    const s = await connected()
    const done: unknown[] = []
    s.conn.onDraftDone((m) => done.push(m))
    daemon.replies = false
    const p = s.conn.send({ type: 'open', id: 'a' })
    await flush()
    daemon.live[0].push({ type: 'draft_done', id: 'r1', ok: true, taskId: 't1' })
    expect(done).toEqual([{ type: 'draft_done', id: 'r1', ok: true, taskId: 't1' }])
    daemon.live[0].push({ type: 'ack', id: 'a', status: 'opened' })
    expect(await p).toEqual({ ok: true, status: 'opened' })
  })

  it('a daemon error reply is still matched FIFO to the in-flight request', async () => {
    const s = await connected()
    daemon.replies = false
    const p = s.conn.send({ type: 'open', id: 'a' })
    await flush()
    daemon.live[0].push({ type: 'error', code: 'bad_request', message: 'nope' })
    expect(await p).toEqual({ ok: false, error: 'nope' })
    expect(s.conn.state()).toBe('connected')
  })

  it('unpair clears the key, closes the socket without reconnecting, and blocks auto pairing', async () => {
    const area = memoryArea()
    await area.set({ daemon: { key: daemon.key, port: PORTS[0] } })
    const s = setup(area)
    await s.conn.connect()
    await s.conn.unpair()
    await flush()
    expect(s.conn.state()).toBe('unpaired')
    expect(daemon.live).toHaveLength(0)
    expect((await area.get('daemon')).daemon).toEqual({ unpaired: true })
    expect(s.t.has(RECONNECT_MS)).toBe(false)
  })

  describe('auto pairing', () => {
    function withFetch(area = memoryArea(), status = 200) {
      const calls: string[] = []
      const t = timers()
      const conn = createDaemonConnection({
        storage: area, WebSocketImpl: FakeWS, extensionId: EXT_ID, setTimer: t.setTimer,
        fetch: async (url) => {
          calls.push(url)
          if (!url.startsWith(`http://127.0.0.1:${daemon.port}/`)) throw new TypeError('connection refused')
          return { ok: status === 200, status, json: async () => ({ code: daemon.code }) }
        },
      })
      return { conn, area, calls }
    }

    it('pairs by itself with a code from the running daemon, then connects', async () => {
      daemon.port = PORTS[2]
      const s = withFetch()
      await s.conn.connect()
      expect(s.calls).toEqual(PORTS.slice(0, 3).map((p) => `http://127.0.0.1:${p}/pair-code`))
      expect(s.conn.state()).toBe('connected')
      expect((await s.area.get('daemon')).daemon).toEqual({ key: daemon.key, port: PORTS[2] })
    })

    it('stays unpaired after the human disconnected, and when another extension holds the daemon', async () => {
      const area = memoryArea()
      await area.set({ daemon: { unpaired: true } })
      const off = withFetch(area)
      await off.conn.connect()
      expect(off.calls).toEqual([])
      expect(off.conn.state()).toBe('unpaired')

      const busy = withFetch(memoryArea(), 409)
      await busy.conn.connect()
      expect(busy.conn.state()).toBe('unpaired')
    })

    it('re-pairs by itself after the daemon rejected the old key', async () => {
      const area = memoryArea()
      await area.set({ daemon: { badKey: true } })
      const s = withFetch(area)
      await s.conn.connect()
      expect(s.conn.state()).toBe('connected')
    })
  })

  it('never writes the key to the console', async () => {
    const logs: unknown[] = []
    const orig = { log: console.log, warn: console.warn, error: console.error }
    console.log = console.warn = console.error = (...a: unknown[]) => void logs.push(...a)
    try {
      const s = setup()
      await s.conn.pair('123456')
      await flush()
    } finally {
      Object.assign(console, orig)
    }
    expect(JSON.stringify(logs)).not.toContain(daemon.key)
  })
})
