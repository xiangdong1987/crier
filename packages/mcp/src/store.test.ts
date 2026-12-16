import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { toResult } from '@crier/protocol'
import { TaskStore } from './store.ts'
import { crierHome, writeJsonAtomic } from './paths.ts'

let dir: string
let open: TaskStore[] = []
let file: string
let clock: Date
const now = () => clock
const reply = (extra: Record<string, unknown> = {}) => ({
  channel: 'x', kind: 'reply', body: 'hi', sourceUrl: 'https://x.com/a/status/1', ...extra,
})

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-store-'))
  file = path.join(dir, 'tasks.json')
  clock = new Date('2026-01-01T00:00:00Z')
})
afterEach(async () => {
  await Promise.all(open.map((s) => s.flush()))
  open = []
  fs.rmSync(dir, { recursive: true, force: true })
})
async function openStore(): Promise<TaskStore> {
  const s = await TaskStore.open(file, now)
  open.push(s)
  return s
}

describe('paths', () => {
  it('crierHome honours CRIER_HOME and creates it 700', () => {
    const p = path.join(dir, 'home')
    process.env.CRIER_HOME = p
    try {
      expect(crierHome()).toBe(p)
      expect(fs.statSync(p).mode & 0o777).toBe(0o700)
    } finally { delete process.env.CRIER_HOME }
  })
  it('crierHome leaves an existing CRIER_HOME dir mode alone', () => {
    const p = path.join(dir, 'h2')
    fs.mkdirSync(p, { mode: 0o755 })
    fs.chmodSync(p, 0o755)
    process.env.CRIER_HOME = p
    try { crierHome(); expect(fs.statSync(p).mode & 0o777).toBe(0o755) } finally { delete process.env.CRIER_HOME }
  })
  it('crierHome tightens an existing default ~/.crier to 700', () => {
    const fakeHome = path.join(dir, 'user')
    const p = path.join(fakeHome, '.crier')
    fs.mkdirSync(p, { recursive: true, mode: 0o755 })
    fs.chmodSync(p, 0o755)
    const oldHome = process.env.HOME
    process.env.HOME = fakeHome
    try { expect(crierHome()).toBe(p); expect(fs.statSync(p).mode & 0o777).toBe(0o700) } finally { process.env.HOME = oldHome }
  })
  it('writeJsonAtomic writes with mode and leaves no tmp files', async () => {
    const f = path.join(dir, 'a.json')
    await writeJsonAtomic(f, { a: 1 })
    expect(JSON.parse(fs.readFileSync(f, 'utf8'))).toEqual({ a: 1 })
    expect(fs.statSync(f).mode & 0o777).toBe(0o600)
    expect(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([])
  })
})

describe('TaskStore', () => {
  it('persists pushed tasks across reopen', async () => {
    const s = await openStore()
    const [r] = await s.push([reply()], 'agent1')
    expect(r.ok).toBe(true)
    const s2 = await openStore()
    expect(s2.list()).toHaveLength(1)
    expect(s2.list()[0].agent).toBe('agent1')
  })

  it('dedupes by externalId', async () => {
    const s = await openStore()
    const [a] = await s.push([reply({ externalId: 'e1' })], 'a')
    const [b] = await s.push([reply({ externalId: 'e1' })], 'b')
    expect(a).toMatchObject({ ok: true, duplicate: false })
    expect(b).toMatchObject({ ok: true, duplicate: true, id: (a as any).id })
    expect(s.list()).toHaveLength(1)
  })

  it('rejects invalid input and caps at 20', async () => {
    const s = await openStore()
    const inputs: unknown[] = Array.from({ length: 22 }, () => reply())
    inputs[0] = { channel: 'x', kind: 'reply', body: 'no source' }
    const res = await s.push(inputs, 'a')
    expect(res).toHaveLength(22)
    expect(res[0].ok).toBe(false)
    expect(res.slice(1, 20).every((r) => r.ok)).toBe(true)
    expect(res[20]).toEqual({ ok: false, reason: 'Too many tasks in one call (max 20)' })
    expect(res[21].ok).toBe(false)
    expect(s.list()).toHaveLength(19)
  })

  it('applies default expiry 48h reply / 7d original', async () => {
    const s = await openStore()
    await s.push([reply(), { channel: 'x', kind: 'original', body: 'b' }], 'a')
    const [r, o] = s.list()
    expect(r.expiresAt).toBe('2026-01-03T00:00:00.000Z')
    expect(o.expiresAt).toBe('2026-01-08T00:00:00.000Z')
  })

  it('transition enforces state machine', async () => {
    const s = await openStore()
    const [r] = await s.push([reply()], 'a') as any
    expect(await s.transition(r.id, 'posted')).toEqual({ ok: false, status: 'pending' })
    expect(await s.transition('nope', 'opened')).toEqual({ ok: false, status: null })
    expect(await s.transition(r.id, 'opened')).toEqual({ ok: true, status: 'opened' })
    clock = new Date('2026-01-01T01:00:00Z')
    expect((await s.transition(r.id, 'posted', { postedUrl: 'https://x.com/me/status/2' })).ok).toBe(true)
    const t = s.list()[0]
    expect(t.postedUrl).toBe('https://x.com/me/status/2')
    expect(t.postedAt).toBe('2026-01-01T01:00:00.000Z')
    expect(await s.transition(r.id, 'cancelled')).toEqual({ ok: false, status: 'posted' })
  })

  it('skipped records reason; pending may be skipped', async () => {
    const s = await openStore()
    const [r] = await s.push([reply()], 'a') as any
    expect((await s.transition(r.id, 'skipped', { skipReason: 'meh' })).ok).toBe(true)
    expect(s.list()[0].skipReason).toBe('meh')
  })

  it('edit works in pending/opened and shows in result', async () => {
    const s = await openStore()
    const [r] = await s.push([reply({ title: 't' })], 'a') as any
    expect(await s.edit(r.id, 'new body', 'new title')).toEqual({ ok: true, status: 'pending' })
    const t = s.list()[0]
    expect(t.body).toBe('new body')
    expect(t.title).toBe('new title')
    expect(toResult(t)).toMatchObject({ finalBody: 'new body', finalTitle: 'new title' })
    await s.transition(r.id, 'skipped')
    expect(await s.edit(r.id, 'x')).toEqual({ ok: false, status: 'skipped' })
    expect(await s.edit('nope', 'x')).toEqual({ ok: false, status: null })
  })

  it('sweep expires and purges old terminal tasks', async () => {
    const s = await openStore()
    await s.push([reply(), reply()], 'a')
    const [t1, t2] = s.list()
    await s.transition(t2.id, 'skipped')
    clock = new Date('2026-01-04T00:00:00Z')
    expect(await s.sweep()).toBe(1)
    expect(s.list().find((t) => t.id === t1.id)!.status).toBe('expired')
    clock = new Date('2026-02-10T00:00:00Z')
    expect(await s.sweep()).toBe(2)
    expect(s.list()).toHaveLength(0)
  })

  it('resultsSince only returns later-updated terminal-or-changed tasks', async () => {
    const s = await openStore()
    await s.push([reply(), reply()], 'a')
    const [a, b] = s.list()
    clock = new Date('2026-01-01T02:00:00Z')
    await s.transition(a.id, 'skipped')
    expect(s.resultsSince(Date.parse('2026-01-01T01:00:00Z')).map((r) => r.id)).toEqual([a.id])
    expect(s.resultsSince().map((r) => r.id).sort()).toEqual([a.id, b.id].sort())
  })

  it('resultsSince compares times, not strings', async () => {
    const s = await openStore()
    await s.push([reply()], 'a')
    const [a] = s.list()
    clock = new Date('2026-01-01T10:00:00.500Z')
    await s.transition(a.id, 'skipped')
    // Same second, no millis: lexically '...00Z' > '...00.500Z', but the time is earlier.
    expect(s.resultsSince(Date.parse('2026-01-01T10:00:00Z')).map((r) => r.id)).toEqual([a.id])
    // Offset form: 17:00+08:00 is 09:00Z, before the update.
    expect(s.resultsSince(Date.parse('2026-01-01T17:00:00+08:00')).map((r) => r.id)).toEqual([a.id])
    expect(s.resultsSince(Date.parse('2026-01-01T19:00:00+08:00'))).toEqual([])
  })

  it('edit sets finalBody/finalTitle only when the text changes', async () => {
    const s = await openStore()
    const [r] = await s.push([{ channel: 'reddit', kind: 'original', body: 'b', title: 't', community: 'c' }], 'a') as any
    expect(await s.edit(r.id, 'b', 't')).toEqual({ ok: true, status: 'pending' })
    expect(toResult(s.list()[0])).toMatchObject({ finalBody: null, finalTitle: null })
    expect(await s.edit(r.id, 'b', 't2')).toEqual({ ok: true, status: 'pending' })
    expect(toResult(s.list()[0])).toMatchObject({ finalBody: null, finalTitle: 't2' })
    expect(await s.edit(r.id, 'b2')).toEqual({ ok: true, status: 'pending' })
    expect(toResult(s.list()[0])).toMatchObject({ finalBody: 'b2', finalTitle: 't2' })
  })

  it('edit rejects an empty title when the task needs one', async () => {
    const s = await openStore()
    const [r] = await s.push([{ channel: 'xiaohongshu', kind: 'original', body: 'b', title: 't' }], 'a') as any
    const res = await s.edit(r.id, 'b', '  ')
    expect(res).toMatchObject({ ok: false, status: 'pending' })
    expect(res.reason).toMatch(/require title/)
    expect(s.list()[0].title).toBe('t')
  })

  it('push rejects an expiresAt already in the past', async () => {
    const s = await openStore()
    const res = await s.push([reply({ expiresAt: '2025-12-31T23:00:00Z' })], 'a')
    expect(res[0]).toMatchObject({ ok: false, reason: expect.stringMatching(/expiresAt/) })
    expect(s.list()).toHaveLength(0)
  })

  it('list filters by status; onChange fires after persist and can unsubscribe', async () => {
    const s = await openStore()
    let n = 0
    const off = s.onChange(() => { n++ })
    await s.push([reply()], 'a')
    expect(n).toBe(1)
    expect(s.list(['opened'])).toHaveLength(0)
    off()
    await s.push([reply()], 'a')
    expect(n).toBe(1)
  })

  it('corrupt file is moved aside and store starts empty', async () => {
    fs.writeFileSync(file, '{not json')
    const s = await openStore()
    expect(s.list()).toEqual([])
    expect(fs.readdirSync(dir).some((n) => n.startsWith('tasks.json.corrupt-'))).toBe(true)
  })

  it('write failure: transition rolls back, reopen shows old state', async () => {
    let fail = false
    const w = async (f: string, d: unknown) => { if (fail) throw new Error('disk full'); return writeJsonAtomic(f, d) }
    const s = await TaskStore.open(file, now, w)
    open.push(s)
    const [r] = await s.push([reply()], 'a') as any
    fail = true
    expect(await s.transition(r.id, 'opened')).toEqual({ ok: false, status: 'pending', error: 'write_failed' })
    expect(await s.edit(r.id, 'zzz')).toEqual({ ok: false, status: 'pending', error: 'write_failed' })
    expect(s.list()[0]).toMatchObject({ status: 'pending', body: 'hi', finalBody: null })
    fail = false
    const s2 = await TaskStore.open(file, now)
    expect(s2.list()[0].status).toBe('pending')
    expect((await s.transition(r.id, 'opened')).ok).toBe(true)
  })

  it('write failure: push reports Could not save task and rolls back', async () => {
    let fail = true
    const w = async (f: string, d: unknown) => { if (fail) throw new Error('nope'); return writeJsonAtomic(f, d) }
    const s = await TaskStore.open(file, now, w)
    open.push(s)
    const res = await s.push([reply(), { bad: 1 }], 'a')
    expect(res[0]).toEqual({ ok: false, reason: 'Could not save task' })
    expect(res[1].ok).toBe(false)
    expect(s.list()).toHaveLength(0)
    fail = false
    expect((await s.push([reply()], 'a'))[0].ok).toBe(true)
  })

  // writer that fails for the Nth call (1-based) in a list
  const flaky = (failOn: number[]) => {
    let n = 0
    return async (f: string, d: unknown) => { n++; if (failOn.includes(n)) throw new Error('boom'); return writeJsonAtomic(f, d) }
  }

  it('concurrent edits: first write fails, second edit survives in memory and on disk', async () => {
    const seed = await openStore()
    const [r] = await seed.push([reply()], 'a') as any
    await seed.flush()
    const s = await TaskStore.open(file, now, flaky([1]))
    open.push(s)
    const [e1, e2] = await Promise.all([s.edit(r.id, 'x'), s.edit(r.id, 'y')])
    expect(e1).toMatchObject({ ok: false, error: 'write_failed' })
    expect(e2.ok).toBe(true)
    expect(s.list()[0].body).toBe('y')
    expect((await TaskStore.open(file, now)).list()[0].body).toBe('y')
  })

  it('concurrent pending->opened (fails) then opened->posted is rejected; disk stays pending', async () => {
    const seed = await openStore()
    const [r] = await seed.push([reply()], 'a') as any
    await seed.flush()
    const s = await TaskStore.open(file, now, flaky([1]))
    open.push(s)
    const [t1, t2] = await Promise.all([s.transition(r.id, 'opened'), s.transition(r.id, 'posted')])
    expect(t1).toMatchObject({ ok: false, error: 'write_failed' })
    expect(t2).toEqual({ ok: false, status: 'pending' })
    expect(s.list()[0].status).toBe('pending')
    expect((await TaskStore.open(file, now)).list()[0].status).toBe('pending')
  })

  it('write A succeeds then B fails: reopen shows A only', async () => {
    const s = await TaskStore.open(file, now, flaky([2]))
    open.push(s)
    const [pa, pb] = await Promise.all([s.push([reply()], 'a'), s.push([reply()], 'a')])
    expect(pa[0].ok).toBe(true)
    expect(pb[0]).toEqual({ ok: false, reason: 'Could not save task' })
    expect(s.list()).toHaveLength(1)
    expect((await TaskStore.open(file, now)).list()).toHaveLength(1)
  })

  it('duplicate externalId within one batch points at the first task', async () => {
    const s = await openStore()
    const res = await s.push([reply({ externalId: 'd' }), reply({ externalId: 'd' })], 'a') as any
    expect(res[0]).toMatchObject({ ok: true, duplicate: false })
    expect(res[1]).toMatchObject({ ok: true, duplicate: true, id: res[0].id })
    const s2 = await TaskStore.open(file, now)
    expect(s2.list().map((t) => t.id)).toEqual([res[0].id])
  })

  it('detects duplicate externalId after reopen', async () => {
    const s = await openStore()
    const [a] = await s.push([reply({ externalId: 'e9' })], 'a') as any
    const s2 = await openStore()
    const [b] = await s2.push([reply({ externalId: 'e9' })], 'a')
    expect(b).toMatchObject({ ok: true, duplicate: true, id: a.id })
  })

  it('a throwing listener does not break later writes or other listeners', async () => {
    const s = await openStore()
    let n = 0
    s.onChange(() => { throw new Error('boom') })
    s.onChange(() => { n++ })
    await s.push([reply()], 'a')
    await s.push([reply()], 'a')
    expect(n).toBe(2)
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).tasks).toHaveLength(2)
  })

  it('listeners do not fire on failed writes', async () => {
    const w = async () => { throw new Error('x') }
    const s = await TaskStore.open(file, now, w)
    let n = 0
    s.onChange(() => { n++ })
    await s.push([reply()], 'a')
    expect(n).toBe(0)
  })

  it('serializes concurrent writes', async () => {
    const s = await openStore()
    await Promise.all(Array.from({ length: 10 }, () => s.push([reply()], 'a')))
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).tasks).toHaveLength(10)
  })
})
