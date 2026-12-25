import { setVault } from './vault.ts'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { PROTOCOL_VERSION } from '@crier/protocol'
import { startDaemon, type DaemonHandle } from './daemon.ts'
import type { PostImage } from './post.ts'

const EXT = 'a'.repeat(32)
const ORIGIN = `chrome-extension://${EXT}`
const TASK = { channel: 'x', kind: 'reply', body: 'hello there', sourceUrl: 'https://x.com/a/status/1' }

let home: string
let clock: number
let daemon: DaemonHandle | null
const sockets: WebSocket[] = []

const basePort = () => 20000 + Math.floor(Math.random() * 30000)

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-daemon-'))
  clock = Date.UTC(2026, 11, 16)
  daemon = null
})
afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate()
  await daemon?.close()
  fs.rmSync(home, { recursive: true, force: true })
})

async function start(extra: { basePort?: number; heartbeatMs?: number; authTimeoutMs?: number; generate?: (p: string) => Promise<string>
  generatePost?: (i: { prompt: string; images: PostImage[] }) => Promise<string>; analyze?: (p: string) => Promise<string> } = {}) {
  daemon = await startDaemon({
    home, basePort: extra.basePort ?? basePort(), now: () => new Date(clock),
    heartbeatMs: extra.heartbeatMs ?? 60_000, authTimeoutMs: extra.authTimeoutMs, generate: extra.generate, generatePost: extra.generatePost,
    analyze: extra.analyze,
  })
  return daemon
}

interface Client { ws: WebSocket; next(type?: string): Promise<any>; closed: Promise<number>; send(m: unknown): void }

function client(p: string, headers: Record<string, string> = {}): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${daemon!.port}${p}`, { headers })
    sockets.push(ws)
    const queue: any[] = []
    const waiters: ((m: any) => void)[] = []
    ws.on('message', (d) => {
      const m = JSON.parse(String(d))
      const w = waiters.shift()
      if (w) w(m); else queue.push(m)
    })
    const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)))
    ws.on('error', reject)
    ws.on('unexpected-response', (_req, res) => reject(new Error(`rejected ${res.statusCode}`)))
    ws.on('open', () => resolve({
      ws, closed,
      send: (m) => ws.send(JSON.stringify(m)),
      async next(type) {
        for (;;) {
          const m = queue.length ? queue.shift() : await new Promise((r, j) => {
            waiters.push(r)
            ws.once('close', () => j(new Error('closed before message')))
          })
          if (!type || m.type === type) return m
        }
      },
    }))
  })
}

const agent = () => client('/agent', { Authorization: `Bearer ${daemon!.localToken}` })
const ext = () => client('/ext', { Origin: ORIGIN })

let rid = 0
async function call(c: Client, method: string, params: unknown = {}) {
  const id = ++rid
  c.send({ id, method, params })
  for (;;) {
    const m = await c.next()
    if (m.id === id) return m
  }
}

async function pairExt(): Promise<string> {
  const a = await agent()
  const { result } = await call(a, 'pairCode')
  const e = await ext()
  e.send({ type: 'pair', code: result.code, extensionId: EXT })
  const m = await e.next()
  expect(m.type).toBe('paired')
  await e.closed
  return m.key
}

async function helloExt(key: string) {
  const e = await ext()
  e.send({ type: 'hello', key })
  expect(await e.next()).toEqual({ type: 'welcome', protocolVersion: PROTOCOL_VERSION, features: ['draft_post', 'mark_done', 'analyze_post'] })
  const snap = await e.next()
  expect(snap.type).toBe('snapshot')
  return { e, snap }
}

describe('daemon auth', () => {
  it('rejects /ext from web origins and without origin', async () => {
    await start()
    await expect(client('/ext', { Origin: 'https://evil.example' })).rejects.toThrow(/rejected 403/)
    await expect(client('/ext')).rejects.toThrow(/rejected 403/)
    await expect(client('/nope', { Origin: ORIGIN })).rejects.toThrow(/rejected 404/)
  })

  it('rejects /agent without token, with wrong token, or with an Origin', async () => {
    await start()
    await expect(client('/agent')).rejects.toThrow(/rejected 401/)
    await expect(client('/agent', { Authorization: 'Bearer nope' })).rejects.toThrow(/rejected 401/)
    await expect(client('/agent', { Authorization: `Bearer ${daemon!.localToken}`, Origin: 'https://evil.example' })).rejects.toThrow(/rejected 403/)
    const a = await agent()
    expect((await call(a, 'status')).result).toEqual({ extensionConnected: false, paired: false, pending: 0, protocolVersion: PROTOCOL_VERSION })
  })

  it('writes daemon.json mode 600 and skips a busy port', async () => {
    const base = basePort()
    const blocker = net.createServer()
    await new Promise<void>((r) => blocker.listen(base, '127.0.0.1', () => r()))
    try {
      const d = await start({ basePort: base })
      expect(d.port).toBe(base + 1)
      const file = path.join(home, 'daemon.json')
      expect(fs.statSync(file).mode & 0o777).toBe(0o600)
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ port: base + 1, pid: process.pid, protocolVersion: PROTOCOL_VERSION, localToken: d.localToken })
    } finally {
      await new Promise((r) => blocker.close(r))
    }
  })
})

describe('pairing over /ext', () => {
  it('pairs, then hello yields welcome + snapshot; reused code is bad_code', async () => {
    await start()
    const a = await agent()
    const { result } = await call(a, 'pairCode')
    expect(result.code).toMatch(/^\d{6}$/)
    let e = await ext()
    e.send({ type: 'pair', code: result.code, extensionId: EXT })
    const paired = await e.next()
    expect(paired.type).toBe('paired')
    await e.closed
    const { snap } = await helloExt(paired.key)
    expect(snap.tasks).toEqual([])
    e = await ext()
    e.send({ type: 'pair', code: result.code, extensionId: EXT })
    expect(await e.next()).toMatchObject({ type: 'error', code: 'bad_code' })
    await e.closed
    expect((await call(a, 'status')).result).toMatchObject({ paired: true, extensionConnected: true })
  })

  it('expired code is bad_code', async () => {
    await start()
    const a = await agent()
    const { result } = await call(a, 'pairCode')
    clock += 11 * 60_000
    const e = await ext()
    e.send({ type: 'pair', code: result.code, extensionId: EXT })
    expect(await e.next()).toMatchObject({ type: 'error', code: 'bad_code' })
  })

  it('pair extensionId must match the Origin', async () => {
    await start()
    const a = await agent()
    const { result } = await call(a, 'pairCode')
    const e = await client('/ext', { Origin: `chrome-extension://${'b'.repeat(32)}` })
    e.send({ type: 'pair', code: result.code, extensionId: EXT })
    expect(await e.next()).toMatchObject({ type: 'error', code: 'bad_request' })
    expect((await call(a, 'status')).result.paired).toBe(false)
  })

  it('wrong key hello is bad_key and closes; other origin is refused once paired', async () => {
    await start()
    await pairExt()
    const e = await ext()
    e.send({ type: 'hello', key: '0'.repeat(64) })
    expect(await e.next()).toMatchObject({ type: 'error', code: 'bad_key' })
    await e.closed
    await expect(client('/ext', { Origin: `chrome-extension://${'b'.repeat(32)}` })).rejects.toThrow(/rejected 403/)
  })

  it('a new authenticated extension replaces the old one; unpair disconnects', async () => {
    await start()
    const key = await pairExt()
    const first = await helloExt(key)
    const second = await helloExt(key)
    await first.e.closed
    const a = await agent()
    expect((await call(a, 'unpair')).result).toBeTruthy()
    await second.e.closed
    expect((await call(a, 'status')).result).toMatchObject({ paired: false, extensionConnected: false })
  })
})

describe('task flow', () => {
  it('push reaches the extension; open/posted ack; results carry the link', async () => {
    await start()
    const key = await pairExt()
    const { e } = await helloExt(key)
    const a = await agent()
    const pushed = await call(a, 'push', { tasks: [TASK], agent: 'Test Agent' })
    const id = pushed.result[0].id
    const snap = await e.next('snapshot')
    expect(snap.tasks.map((t: any) => t.id)).toEqual([id])
    expect((await call(a, 'status')).result.pending).toBe(1)

    e.send({ type: 'open', id })
    expect(await e.next('ack')).toEqual({ type: 'ack', id, status: 'opened' })
    e.send({ type: 'posted', id: 'missing', url: 'https://x.com/me/status/2' })
    expect(await e.next('error')).toMatchObject({ code: 'bad_request' })
    e.send({ type: 'posted', id, url: 'https://x.com/me/status/2' })
    expect(await e.next('ack')).toEqual({ type: 'ack', id, status: 'posted' })
    e.send({ type: 'open', id })
    expect((await e.next('error')).message).toContain('posted')

    const res = await call(a, 'results', {})
    expect(res.result).toEqual([expect.objectContaining({ id, status: 'posted', postedUrl: 'https://x.com/me/status/2' })])
  })

  it('posted without a url marks the task done with no link', async () => {
    await start()
    const key = await pairExt()
    const { e } = await helloExt(key)
    const a = await agent()
    const id = (await call(a, 'push', { tasks: [TASK], agent: 'Test Agent' })).result[0].id
    e.send({ type: 'open', id })
    expect(await e.next('ack')).toEqual({ type: 'ack', id, status: 'opened' })
    e.send({ type: 'posted', id })
    expect(await e.next('ack')).toEqual({ type: 'ack', id, status: 'posted' })
    e.send({ type: 'posted', id })
    expect(await e.next('ack')).toEqual({ type: 'ack', id, status: 'posted' })
    const res = await call(a, 'results', {})
    expect(res.result).toEqual([expect.objectContaining({ id, status: 'posted', postedUrl: null })])
  })

  it('a posted task becomes a note in the vault, with the saved polish points', async () => {
    await start()
    const key = await pairExt()
    const { e } = await helloExt(key)
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-vault-'))
    try {
      setVault(home, vault)
      const a = await agent()
      const id = (await call(a, 'push', { tasks: [TASK], agent: 'Test Agent' })).result[0].id
      e.send({ type: 'edit', id, body: 'polished hello', points: 'shorter' })
      expect(await e.next('ack')).toMatchObject({ id })
      e.send({ type: 'open', id })
      await e.next('ack')
      e.send({ type: 'posted', id, url: 'https://x.com/me/status/7' })
      expect(await e.next('ack')).toEqual({ type: 'ack', id, status: 'posted' })
      const dir = path.join(vault, 'posted')
      // The note file appears before its text is written: wait for the whole note.
      const note = () => { const [f] = fs.existsSync(dir) ? fs.readdirSync(dir) : []; return f ? fs.readFileSync(path.join(dir, f), 'utf8') : '' }
      await vi.waitFor(() => expect(note()).toContain('- shorter'))
      expect(fs.readdirSync(dir)).toHaveLength(1)
      const md = note()
      expect(md).toContain('polished hello')
      expect(md).toContain('url: https://x.com/me/status/7')
      expect(md).toContain('- shorter')
    } finally {
      fs.rmSync(vault, { recursive: true, force: true })
    }
  })

  it('malformed messages get bad_request without closing; edit/skip/cancel work', async () => {
    await start()
    const key = await pairExt()
    const { e } = await helloExt(key)
    e.ws.send('not json')
    expect(await e.next('error')).toMatchObject({ code: 'bad_request' })
    e.send({ type: 'open' })
    expect(await e.next('error')).toMatchObject({ code: 'bad_request' })
    const a = await agent()
    const [t1, t2] = (await call(a, 'push', { tasks: [TASK, { ...TASK, body: 'second' }], agent: 'A' })).result
    e.send({ type: 'edit', id: t1.id, body: 'changed' })
    expect(await e.next('ack')).toEqual({ type: 'ack', id: t1.id, status: 'pending' })
    e.send({ type: 'skip', id: t1.id, reason: 'meh' })
    expect(await e.next('ack')).toEqual({ type: 'ack', id: t1.id, status: 'skipped' })
    expect((await call(a, 'cancel', { id: t2.id })).result).toEqual({ id: t2.id, status: 'cancelled' })
    expect((await call(a, 'cancel', { id: t2.id })).error.message).toContain('cancelled')
    expect((await call(a, 'cancel', { id: 'missing' })).error.message).toContain('unknown task')
    expect((await call(a, 'list', { statuses: ['skipped'] })).result).toEqual([expect.objectContaining({ id: t1.id, finalBody: 'changed', skipReason: 'meh' })])
    expect((await call(a, 'nope')).error.message).toBeTruthy()
  })

  it('results since compares as dates and rejects a bad since', async () => {
    await start()
    const a = await agent()
    const [t] = (await call(a, 'push', { tasks: [TASK], agent: 'A' })).result
    clock += 500
    expect((await call(a, 'cancel', { id: t.id })).result.status).toBe('cancelled')
    const iso = new Date(clock - 500).toISOString().replace('.000Z', 'Z')
    expect((await call(a, 'results', { since: iso })).result.map((r: any) => r.id)).toEqual([t.id])
    expect((await call(a, 'results', { since: '2026-12-16T07:00:00+08:00' })).result.map((r: any) => r.id)).toEqual([t.id])
    expect((await call(a, 'results', { since: '2026-12-16T09:00:00+08:00' })).result).toEqual([])
    expect((await call(a, 'results', { since: 'yesterday' })).error.message).toBe('since must be an ISO 8601 date-time')
  })

  it('snapshot leaves out terminal tasks older than 24 hours', async () => {
    await start()
    const key = await pairExt()
    const { e } = await helloExt(key)
    const a = await agent()
    const [old, live] = (await call(a, 'push', { tasks: [TASK, { ...TASK, body: 'two' }], agent: 'A' })).result
    await e.next('snapshot')
    e.send({ type: 'skip', id: old.id })
    await e.next('ack') // the snapshot for this change arrives before the ack
    clock += 25 * 3_600_000
    await call(a, 'push', { tasks: [{ ...TASK, body: 'three' }], agent: 'A' })
    const snap = await e.next('snapshot')
    const ids = snap.tasks.map((t: any) => t.id)
    expect(ids).toContain(live.id)
    expect(ids).not.toContain(old.id)
    expect(ids).toHaveLength(2)
  })

  it('a repeated action acks with the current status; a conflicting one says the status', async () => {
    await start()
    const key = await pairExt()
    const { e } = await helloExt(key)
    const a = await agent()
    const [t] = (await call(a, 'push', { tasks: [TASK], agent: 'A' })).result
    e.send({ type: 'open', id: t.id })
    expect(await e.next('ack')).toEqual({ type: 'ack', id: t.id, status: 'opened' })
    e.send({ type: 'open', id: t.id })
    expect(await e.next('ack')).toEqual({ type: 'ack', id: t.id, status: 'opened' })
    e.send({ type: 'posted', id: t.id, url: 'https://x.com/me/status/9' })
    expect(await e.next('ack')).toEqual({ type: 'ack', id: t.id, status: 'posted' })
    e.send({ type: 'posted', id: t.id, url: 'https://x.com/me/status/9' })
    expect(await e.next('ack')).toEqual({ type: 'ack', id: t.id, status: 'posted' })
    e.send({ type: 'skip', id: t.id })
    expect(await e.next('error')).toMatchObject({ code: 'bad_request', status: 'posted' })
  })

  it('a second posted with a different url is refused, not silently dropped', async () => {
    await start()
    const key = await pairExt()
    const { e } = await helloExt(key)
    const a = await agent()
    const [t] = (await call(a, 'push', { tasks: [TASK], agent: 'A' })).result
    e.send({ type: 'open', id: t.id })
    expect(await e.next('ack')).toEqual({ type: 'ack', id: t.id, status: 'opened' })
    e.send({ type: 'posted', id: t.id, url: 'https://x.com/me/status/9' })
    expect(await e.next('ack')).toEqual({ type: 'ack', id: t.id, status: 'posted' })
    e.send({ type: 'posted', id: t.id, url: 'https://x.com/me/status/10' })
    expect(await e.next('error')).toMatchObject({ code: 'bad_request', status: 'posted', message: expect.stringMatching(/already posted/) })
    const [stored] = (await call(a, 'list', {})).result.filter((x: any) => x.id === t.id)
    expect(stored.postedUrl).toBe('https://x.com/me/status/9')
  })

  it('edit with an empty required title is refused with the reason', async () => {
    await start()
    const key = await pairExt()
    const { e } = await helloExt(key)
    const a = await agent()
    const [t] = (await call(a, 'push', { tasks: [{ channel: 'v2ex', kind: 'original', body: 'b', title: 't' }], agent: 'A' })).result
    e.send({ type: 'edit', id: t.id, body: 'b', title: '' })
    expect(await e.next('error')).toMatchObject({ code: 'bad_request', message: expect.stringMatching(/require title/) })
  })

  it('sends ping within heartbeatMs', async () => {
    await start({ heartbeatMs: 50 })
    const key = await pairExt()
    const { e } = await helloExt(key)
    expect(await e.next('ping')).toEqual({ type: 'ping' })
  })

  it('shutdown closes the server and removes daemon.json', async () => {
    const d = await start()
    const a = await agent()
    const r = await call(a, 'shutdown')
    expect(r.result).toBeTruthy()
    await a.closed
    await d.close()
    expect(fs.existsSync(path.join(home, 'daemon.json'))).toBe(false)
    daemon = null
  })

  it('closed resolves after an /agent shutdown', async () => {
    const d = await start()
    const a = await agent()
    await call(a, 'shutdown')
    await d.closed
    expect(fs.existsSync(path.join(home, 'daemon.json'))).toBe(false)
    daemon = null
  })
})

// Reserved opcode 0x3, masked, zero length: a protocol error on the server side.
const BAD_FRAME = Buffer.from([0x83, 0x80, 0, 0, 0, 0])

async function stillAlive() {
  const a = await agent()
  expect((await call(a, 'status')).result.protocolVersion).toBe(PROTOCOL_VERSION)
}

describe('robustness', () => {
  it('survives oversize and invalid frames on /agent', async () => {
    await start()
    const a1 = await agent()
    a1.ws.send('x'.repeat(300 * 1024))
    await a1.closed
    const a2 = await agent()
    ;(a2.ws as any)._socket.write(BAD_FRAME)
    await a2.closed
    await stillAlive()
  })

  it('survives oversize and invalid frames on unauthenticated /ext', async () => {
    await start()
    const e1 = await ext()
    e1.ws.send('x'.repeat(300 * 1024))
    await e1.closed
    const e2 = await ext()
    ;(e2.ws as any)._socket.write(BAD_FRAME)
    await e2.closed
    await stillAlive()
  })

  it('pairing write failure answers bad_request without crashing', async () => {
    fs.mkdirSync(path.join(home, 'pairing.json', 'blocker'), { recursive: true })
    await start()
    const a = await agent()
    const { result } = await call(a, 'pairCode')
    const e = await ext()
    e.send({ type: 'pair', code: result.code, extensionId: EXT })
    expect(await e.next()).toEqual({ type: 'error', code: 'bad_request', message: 'pairing could not be saved' })
    await e.closed
    await stillAlive()
  })

  it('closes a silent /ext connection after authTimeoutMs', async () => {
    await start({ authTimeoutMs: 50 })
    const e = await ext()
    expect(await e.closed).toBe(4001)
  })

  it('caps concurrent unauthenticated /ext connections', async () => {
    await start()
    for (let i = 0; i < 8; i++) await ext()
    await expect(ext()).rejects.toThrow(/rejected 503/)
    await stillAlive()
  })
})

describe('images', () => {
  const XHS = { channel: 'xiaohongshu', kind: 'original', body: 'b', title: 't' }
  const writeImg = (name: string, bytes: number) => {
    const p = path.join(home, '..', `${path.basename(home)}-${name}`)
    const buf = Buffer.alloc(bytes)
    for (let i = 0; i < bytes; i++) buf[i] = i % 251
    fs.writeFileSync(p, buf)
    extraFiles.push(p)
    return { p, buf }
  }
  const extraFiles: string[] = []
  afterEach(() => { for (const f of extraFiles.splice(0)) fs.rmSync(f, { force: true }) })

  it('copies images at push time and serves them in chunks after the original is gone', async () => {
    await start()
    const key = await pairExt()
    const { e } = await helloExt(key)
    const a = await agent()
    const big = writeImg('big.png', 300 * 1024)
    const small = writeImg('small.webp', 10)
    const [r] = (await call(a, 'push', { tasks: [{ ...XHS, images: [big.p, small.p] }], agent: 'A' })).result
    expect(r.ok).toBe(true)
    const snap = await e.next('snapshot')
    expect(snap.tasks.find((t: any) => t.id === r.id).imageCount).toBe(2)
    const dir = path.join(home, 'images', r.id)
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700)
    expect(fs.statSync(path.join(dir, '0.png')).mode & 0o777).toBe(0o600)
    fs.rmSync(big.p)

    e.send({ type: 'image', id: r.id, index: 0 })
    const parts: Buffer[] = []
    for (let seq = 0; ; seq++) {
      const c = await e.next('image_chunk')
      expect(c).toMatchObject({ id: r.id, index: 0, seq, mime: 'image/png' })
      parts.push(Buffer.from(c.data, 'base64'))
      if (c.last) break
    }
    expect(parts.length).toBe(3)
    expect(Buffer.concat(parts).equals(big.buf)).toBe(true)

    e.send({ type: 'image', id: r.id, index: 1 })
    expect(await e.next('image_chunk')).toMatchObject({ index: 1, seq: 0, last: true, mime: 'image/webp' })
  })

  it('rejects missing, oversize and wrong-channel images per task; nothing is kept for rejected ones', async () => {
    await start()
    const a = await agent()
    const ok = writeImg('ok.png', 10)
    const huge = writeImg('huge.jpg', 10 * 1024 * 1024 + 1)
    const res = (await call(a, 'push', { tasks: [
      { ...XHS, images: [ok.p, path.join(home, 'nope.png')] },
      { ...XHS, images: [huge.p] },
      { channel: 'x', kind: 'original', body: 'b', images: [ok.p] },
      { ...XHS, images: [ok.p], externalId: 'e1' },
      { ...XHS, images: [ok.p], externalId: 'e1' },
    ], agent: 'A' })).result
    expect(res[0]).toEqual({ ok: false, reason: expect.stringMatching(/^images\[1\]: .*(not found|no such)/i) })
    expect(res[1]).toEqual({ ok: false, reason: expect.stringMatching(/^images\[0\]: .*10 MB/) })
    expect(res[2]).toEqual({ ok: false, reason: 'images are only supported for xiaohongshu' })
    expect(res[3]).toMatchObject({ ok: true, duplicate: false })
    expect(res[4]).toEqual({ ok: true, id: res[3].id, duplicate: true })
    expect(fs.readdirSync(path.join(home, 'images'))).toEqual([res[3].id])
  })

  it('refuses images of unknown tasks, out-of-range indexes and finished tasks; finished tasks lose their images', async () => {
    await start()
    const key = await pairExt()
    const { e } = await helloExt(key)
    const a = await agent()
    const img = writeImg('one.png', 10)
    const [r] = (await call(a, 'push', { tasks: [{ ...XHS, images: [img.p] }], agent: 'A' })).result
    e.send({ type: 'image', id: 'nope', index: 0 })
    expect(await e.next('error')).toMatchObject({ code: 'bad_request', message: expect.stringMatching(/unknown task/) })
    e.send({ type: 'image', id: r.id, index: 1 })
    expect(await e.next('error')).toMatchObject({ message: expect.stringMatching(/has 1 image/) })
    await call(a, 'cancel', { id: r.id })
    e.send({ type: 'image', id: r.id, index: 0 })
    expect(await e.next('error')).toMatchObject({ status: 'cancelled' })
    for (let i = 0; i < 50 && fs.existsSync(path.join(home, 'images', r.id)); i++) await new Promise((res) => setTimeout(res, 10))
    expect(fs.existsSync(path.join(home, 'images', r.id))).toBe(false)
  })

  it('a 21st task is refused without copying its images', async () => {
    await start()
    const a = await agent()
    const img = writeImg('n.png', 10)
    const tasks = [...Array.from({ length: 20 }, (_, i) => ({ ...TASK, body: `b${i}` })), { ...XHS, images: [img.p] }]
    const res = (await call(a, 'push', { tasks, agent: 'A' })).result
    expect(res).toHaveLength(21)
    expect(res.slice(0, 20).every((r: any) => r.ok)).toBe(true)
    expect(res[20]).toEqual({ ok: false, reason: 'Too many tasks in one call (max 20)' })
    expect(fs.existsSync(path.join(home, 'images')) ? fs.readdirSync(path.join(home, 'images')) : []).toEqual([])
  })

  it('loads a tasks file written before images existed', async () => {
    const legacy = { id: 'old', agent: 'A', channel: 'x', kind: 'original', body: 'b', title: null, community: null, sourceUrl: null,
      sourceSummary: null, reason: null, externalId: null, status: 'pending', createdAt: new Date(clock).toISOString(),
      updatedAt: new Date(clock).toISOString(), expiresAt: new Date(clock + 3_600_000).toISOString(),
      postedUrl: null, postedAt: null, finalBody: null, finalTitle: null, skipReason: null }
    fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify({ version: 1, tasks: [legacy] }))
    await start()
    const a = await agent()
    expect((await call(a, 'list', {})).result).toEqual([expect.objectContaining({ id: 'old', imageCount: 0 })])
  })
})

describe('right-click replies', () => {
  const REQ = { type: 'draft_reply', channel: 'x', sourceUrl: 'https://x.com/bob/status/42', author: 'bob', text: 'CI took two hours again' }

  /** A generator the test settles by hand; `prompts` records what it was asked. */
  function manual() {
    const prompts: string[] = []
    const pending: { resolve(s: string): void; reject(e: Error): void }[] = []
    const generate = (p: string) => { prompts.push(p); return new Promise<string>((resolve, reject) => pending.push({ resolve, reject })) }
    return { prompts, pending, generate }
  }

  async function ready(generate: (p: string) => Promise<string>) {
    await start({ generate })
    const key = await pairExt()
    const { e } = await helloExt(key)
    return e
  }

  it('accepts, drafts with the voice file, and stores a reply task', async () => {
    const g = manual()
    const e = await ready(g.generate)
    fs.writeFileSync(path.join(home, 'voice.md'), 'I make a CI cache tool.')
    e.send({ ...REQ, id: 'r1' })
    expect(await e.next('draft_accepted')).toEqual({ type: 'draft_accepted', id: 'r1' })
    await vi.waitFor(() => expect(g.pending).toHaveLength(1))
    expect(g.prompts[0]).toContain('I make a CI cache tool.')
    expect(g.prompts[0]).toContain('CI took two hours again')
    g.pending[0].resolve('"Have you tried caching deps?"\n')
    const done = await e.next('draft_done')
    expect(done).toMatchObject({ id: 'r1', ok: true, body: 'Have you tried caching deps?' })
    const a = await agent()
    const tasks = (await call(a, 'list', {})).result
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({
      id: done.taskId, agent: 'right-click', channel: 'x', kind: 'reply', status: 'pending',
      body: 'Have you tried caching deps?', sourceUrl: REQ.sourceUrl, sourceSummary: REQ.text,
    })
  })

  it('tells the AI when X showed the reader a translation', async () => {
    const g = manual()
    const e = await ready(g.generate)
    e.send({ ...REQ, id: 'r1', translatedFrom: 'Translated from Japanese' })
    await vi.waitFor(() => expect(g.pending).toHaveLength(1))
    expect(g.prompts[0]).toContain('(its label: "Translated from Japanese")')
    g.pending[0].resolve('ok')
    await e.next('draft_done')
  })

  it('drafts with the vault voice and facts', async () => {
    const g = manual()
    const e = await ready(g.generate)
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-vault-'))
    try {
      setVault(home, vault)
      fs.writeFileSync(path.join(vault, 'voice.md'), 'Dry humour, short.')
      fs.writeFileSync(path.join(vault, 'facts.md'), 'Game: https://example.com/town')
      e.send({ ...REQ, id: 'r1' })
      await e.next('draft_accepted')
      await vi.waitFor(() => expect(g.pending).toHaveLength(1))
      expect(g.prompts[0]).toContain('Dry humour, short.')
      expect(g.prompts[0]).toContain('Game: https://example.com/town')
    } finally {
      fs.rmSync(vault, { recursive: true, force: true })
    }
  })

  it('reports a failed or empty generation without creating a task', async () => {
    const g = manual()
    const e = await ready(g.generate)
    e.send({ ...REQ, id: 'r1' })
    await e.next('draft_accepted')
    await vi.waitFor(() => expect(g.pending).toHaveLength(1))
    g.pending[0].reject(new Error('cannot find command claude'))
    expect(await e.next('draft_done')).toEqual({ type: 'draft_done', id: 'r1', ok: false, error: 'cannot find command claude' })
    e.send({ ...REQ, id: 'r2' })
    await e.next('draft_accepted')
    await vi.waitFor(() => expect(g.pending).toHaveLength(2))
    g.pending[1].resolve('  ""  ')
    expect(await e.next('draft_done')).toMatchObject({ id: 'r2', ok: false, error: 'the AI returned an empty reply' })
    const a = await agent()
    expect((await call(a, 'list', {})).result).toEqual([])
  })

  it('refuses a second draft of the same post and a third at once', async () => {
    const g = manual()
    const e = await ready(g.generate)
    e.send({ ...REQ, id: 'r1' })
    await e.next('draft_accepted')
    e.send({ ...REQ, id: 'r2' })
    expect(await e.next('error')).toMatchObject({ message: 'already drafting a reply to this post' })
    e.send({ ...REQ, id: 'r3', sourceUrl: 'https://x.com/bob/status/43' })
    await e.next('draft_accepted')
    e.send({ ...REQ, id: 'r4', sourceUrl: 'https://x.com/bob/status/44' })
    expect(await e.next('error')).toMatchObject({ message: 'too many replies drafting; try again shortly' })
  })

  it('still stores the task when the extension left while drafting', async () => {
    const g = manual()
    const e = await ready(g.generate)
    e.send({ ...REQ, id: 'r1' })
    await e.next('draft_accepted')
    await vi.waitFor(() => expect(g.pending).toHaveLength(1))
    e.ws.close()
    await e.closed
    g.pending[0].resolve('Nice one')
    const a = await agent()
    await vi.waitFor(async () => expect((await call(a, 'list', {})).result).toHaveLength(1))
  })
})

describe('posts composed in X', () => {
  const IMG = (id: string, index: number) => ({ type: 'draft_post_image', id, index, mediaType: 'image/jpeg', data: `img${index}` })
  const POST = { type: 'draft_post', channel: 'x', notes: 'launched v1 today', imageCount: 0 }

  async function ready(generatePost: (i: { prompt: string; images: PostImage[] }) => Promise<string>, generate?: (p: string) => Promise<string>) {
    await start({ generatePost, generate })
    const key = await pairExt()
    const { e } = await helloExt(key)
    return e
  }

  it('welcome lists draft_post', async () => {
    await start()
    const key = await pairExt()
    const e = await ext()
    e.send({ type: 'hello', key })
    expect(await e.next('welcome')).toMatchObject({ features: ['draft_post', 'mark_done', 'analyze_post'] })
  })

  it('draft_post with images drafts and answers draft_done', async () => {
    const generatePost = vi.fn(async (_i: { prompt: string; images: PostImage[] }) => '\u201cShipped v1\u201d')
    const e = await ready(generatePost)
    e.send(IMG('p1', 1)); e.send(IMG('p1', 0))
    e.send({ ...POST, id: 'p1', imageCount: 2 })
    expect(await e.next('draft_accepted')).toEqual({ type: 'draft_accepted', id: 'p1' })
    expect(await e.next('draft_done')).toEqual({ type: 'draft_done', id: 'p1', ok: true, body: 'Shipped v1' })
    expect(generatePost).toHaveBeenCalledTimes(1)
    const input = generatePost.mock.calls[0][0]
    expect(input.images.map((i) => i.data)).toEqual(['img0', 'img1'])
    expect(input.prompt).toContain('launched v1 today')
    const a = await agent()
    expect((await call(a, 'list', {})).result).toEqual([])
  })

  it('draft_post missing an image fails', async () => {
    const generatePost = vi.fn(async () => 'x')
    const e = await ready(generatePost)
    e.send(IMG('p1', 0))
    e.send({ ...POST, id: 'p1', imageCount: 2 })
    await e.next('draft_accepted')
    expect(await e.next('draft_done')).toEqual({ type: 'draft_done', id: 'p1', ok: false, error: 'some images did not arrive; try again' })
    expect(generatePost).not.toHaveBeenCalled()
  })

  it('stray images expire after 30 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const generatePost = vi.fn(async () => 'x')
      const e = await ready(generatePost)
      e.send(IMG('p1', 0))
      await new Promise((r) => setImmediate(r))
      await vi.advanceTimersByTimeAsync(30_000)
      e.send({ ...POST, id: 'p1', imageCount: 1 })
      await e.next('draft_accepted')
      expect(await e.next('draft_done')).toMatchObject({ ok: false, error: 'some images did not arrive; try again' })
      expect(generatePost).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('empty draft_post is refused', async () => {
    const generatePost = vi.fn(async () => 'x')
    const e = await ready(generatePost)
    e.send({ ...POST, id: 'p1', notes: '  \n', imageCount: 0 })
    expect(await e.next('error')).toMatchObject({ code: 'bad_request', message: 'nothing to write from' })
    expect(generatePost).not.toHaveBeenCalled()
  })

  it('posts and replies share the drafting limit', async () => {
    const generatePost = vi.fn(() => new Promise<string>(() => {}))
    const e = await ready(generatePost)
    e.send({ ...POST, id: 'p1' })
    await e.next('draft_accepted')
    e.send({ ...POST, id: 'p2' })
    await e.next('draft_accepted')
    e.send({ type: 'draft_reply', id: 'r1', channel: 'x', sourceUrl: 'https://x.com/bob/status/42', author: 'bob', text: 'hi' })
    expect(await e.next('error')).toMatchObject({ message: expect.stringContaining('too many') })
    e.send({ ...POST, id: 'p3' })
    expect(await e.next('error')).toMatchObject({ message: 'too many drafts running; try again shortly' })
  })

  it('image frames never get a reply', async () => {
    const generatePost = vi.fn(async () => 'x')
    const e = await ready(generatePost)
    const msgs: any[] = []
    e.ws.on('message', (d) => msgs.push(JSON.parse(String(d))))
    for (const id of ['a', 'b', 'c', 'd', 'e']) e.send(IMG(id, 0)) // the fifth id is over the limit
    e.send({ ...IMG('big', 0), data: 'x'.repeat(240_001) })
    for (const id of ['e', 'big']) {
      e.send({ ...POST, id, imageCount: 1 })
      expect(await e.next('draft_accepted')).toEqual({ type: 'draft_accepted', id })
      expect(await e.next('draft_done')).toMatchObject({ id, ok: false, error: 'some images did not arrive; try again' })
    }
    expect(msgs.filter((m) => m.type === 'error')).toEqual([])
    expect(generatePost).not.toHaveBeenCalled()
  })

  it('an empty post says so', async () => {
    const e = await ready(async () => '  ""  ')
    e.send({ ...POST, id: 'p1' })
    await e.next('draft_accepted')
    expect(await e.next('draft_done')).toMatchObject({ id: 'p1', ok: false, error: 'the AI returned an empty post' })
  })

  it('a refused draft_post drops its stored images', async () => {
    const generatePost = vi.fn(async () => 'x')
    const e = await ready(generatePost)
    e.send(IMG('p1', 0))
    e.send({ ...POST, id: 'p1', notes: ' ', imageCount: 0 })
    expect(await e.next('error')).toMatchObject({ message: 'nothing to write from' })
    e.send({ ...POST, id: 'p1', imageCount: 1 })
    await e.next('draft_accepted')
    expect(await e.next('draft_done')).toMatchObject({ ok: false, error: 'some images did not arrive; try again' })
    expect(generatePost).not.toHaveBeenCalled()
  })

  it('a CLI that exits non-zero surfaces its stream-json error', async () => {
    const script = `console.log(JSON.stringify({type:'result',is_error:true,result:'Credit balance is too low'})); process.exit(1)`
    const old = process.env.CRIER_POST_CMD
    process.env.CRIER_POST_CMD = JSON.stringify([process.execPath, '-e', script])
    try {
      await start()
      const key = await pairExt()
      const { e } = await helloExt(key)
      e.send({ ...POST, id: 'p1' })
      await e.next('draft_accepted')
      expect(await e.next('draft_done')).toMatchObject({ ok: false, error: expect.stringContaining('Credit balance is too low') })
    } finally {
      if (old === undefined) delete process.env.CRIER_POST_CMD
      else process.env.CRIER_POST_CMD = old
    }
  })

  it('generator failure is reported', async () => {
    const e = await ready(async () => { throw new Error('boom') })
    e.send({ ...POST, id: 'p1' })
    await e.next('draft_accepted')
    expect(await e.next('draft_done')).toEqual({ type: 'draft_done', id: 'p1', ok: false, error: 'boom' })
  })
})

describe('auto pairing over HTTP', () => {
  const CRIER = 'chrome-extension://hffkcogcdjkdefihffnankihckimdpil'
  const ask = (headers: Record<string, string>, method = 'POST') =>
    fetch(`http://127.0.0.1:${daemon!.port}/pair-code`, { method, headers })

  it.each([
    ['development build', 'hffkcogcdjkdefihffnankihckimdpil'],
    ['Chrome Web Store build', 'miifppmoalhfofecegddgdjmgcfllcna'],
  ])('hands the Crier extension (%s) a code that pairs it', async (_build, extensionId) => {
    await start()
    const origin = `chrome-extension://${extensionId}`
    const r = await ask({ Origin: origin })
    expect(r.status).toBe(200)
    expect(r.headers.get('access-control-allow-origin')).toBeNull()
    const { code } = await r.json()
    expect(code).toMatch(/^\d{6}$/)
    const e = await client('/ext', { Origin: origin })
    e.send({ type: 'pair', code, extensionId })
    expect(await e.next()).toMatchObject({ type: 'paired' })
  })

  it('refuses web pages, other extensions, GET and a forged Host', async () => {
    await start()
    expect((await ask({ Origin: 'https://evil.example' })).status).toBe(403)
    expect((await ask({ Origin: `chrome-extension://${'b'.repeat(32)}` })).status).toBe(403)
    expect((await ask({})).status).toBe(403)
    expect((await ask({ Origin: CRIER }, 'GET')).status).toBe(405)
    const forged = await new Promise<number>((resolve, reject) => {
      const req = net.connect(daemon!.port, '127.0.0.1', () => {
        req.write(`POST /pair-code HTTP/1.1\r\nHost: evil.example:${daemon!.port}\r\nOrigin: ${CRIER}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
      })
      let buf = ''
      req.on('data', (d) => { buf += d })
      req.on('end', () => resolve(Number(buf.split(' ')[1])))
      req.on('error', reject)
    })
    expect(forged).toBe(403)
  })

  it('gives no code while a paired extension is connected', async () => {
    await start()
    const key = await pairExt()
    await helloExt(key)
    expect((await ask({ Origin: CRIER })).status).toBe(409)
  })
})

describe('analyze_post', () => {
  const REQ = { type: 'analyze_post', channel: 'x', sourceUrl: 'https://x.com/SpaceX/status/2134363928826159404', author: 'SpaceX',
    text: 'Starship moving to the pad for Flight 16', stats: '479 replies, 14143 likes' }
  let vault: string
  beforeEach(() => { vault = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-vault-')) })
  afterEach(() => fs.rmSync(vault, { recursive: true, force: true }))

  async function ready(analyze: (p: string) => Promise<string>) {
    await start({ analyze })
    const key = await pairExt()
    const { e } = await helloExt(key)
    return e
  }

  it('saves an analysis note, merges the patterns file, and names the note', async () => {
    setVault(home, vault)
    fs.writeFileSync(path.join(vault, 'voice.md'), 'I build indie tools.')
    fs.writeFileSync(path.join(vault, 'patterns.md'), '- Lead with a number.')
    const prompts: string[] = []
    const e = await ready(async (p) => { prompts.push(p); return prompts.length === 1 ? '## Hook\nNames the flight.' : '- Lead with a number.\n- Name the milestone.' })
    e.send({ ...REQ, id: 'a1' })
    expect(await e.next('draft_accepted')).toEqual({ type: 'draft_accepted', id: 'a1' })
    const done = await e.next('draft_done')
    expect(done).toEqual({ type: 'draft_done', id: 'a1', ok: true, note: path.join('analyses', '2026-12-16-spacex-26159404.md') })
    expect(prompts[0]).toContain('479 replies, 14143 likes')
    expect(prompts[0]).toContain('I build indie tools.')
    expect(prompts[1]).toContain('<patterns>\n- Lead with a number.\n</patterns>')
    expect(prompts[1]).toContain('## Hook\nNames the flight.')
    expect(fs.readFileSync(path.join(vault, done.note), 'utf8')).toContain('Names the flight.')
    expect(fs.readFileSync(path.join(vault, 'patterns.md'), 'utf8')).toBe('- Lead with a number.\n- Name the milestone.\n')
    const a = await agent()
    expect((await call(a, 'list', {})).result).toEqual([])
  })

  it('refuses without a notes folder', async () => {
    const e = await ready(async () => 'x')
    e.send({ ...REQ, id: 'a1' })
    expect(await e.next('error')).toMatchObject({ code: 'bad_request', message: expect.stringMatching(/crier-mcp vault/) })
  })

  it('keeps the note when the merge fails, and says so', async () => {
    setVault(home, vault)
    let n = 0
    const e = await ready(async () => { if (++n === 2) throw new Error('timed out'); return '## Hook' })
    e.send({ ...REQ, id: 'a1' })
    await e.next('draft_accepted')
    const done = await e.next('draft_done')
    expect(done).toMatchObject({ id: 'a1', ok: false, note: path.join('analyses', '2026-12-16-spacex-26159404.md') })
    expect(done.error).toMatch(/patterns file was not updated: timed out/)
    expect(fs.existsSync(path.join(vault, done.note))).toBe(true)
    expect(fs.existsSync(path.join(vault, 'patterns.md'))).toBe(false)
  })

  it('refuses a second analysis of the same post while one runs', async () => {
    setVault(home, vault)
    const e = await ready(() => new Promise<string>(() => {}))
    e.send({ ...REQ, id: 'a1' })
    await e.next('draft_accepted')
    e.send({ ...REQ, id: 'a2' })
    expect(await e.next('error')).toMatchObject({ message: 'already analyzing this post' })
  })
})
