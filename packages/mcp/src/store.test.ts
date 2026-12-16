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
    expect(s.transition(r.id, 'posted')).toEqual({ ok: false, status: 'pending' })
    expect(s.transition('nope', 'opened')).toEqual({ ok: false, status: null })
    expect(s.transition(r.id, 'opened')).toEqual({ ok: true, status: 'opened' })
    clock = new Date('2026-01-01T01:00:00Z')
    expect(s.transition(r.id, 'posted', { postedUrl: 'https://x.com/me/status/2' }).ok).toBe(true)
    const t = s.list()[0]
    expect(t.postedUrl).toBe('https://x.com/me/status/2')
    expect(t.postedAt).toBe('2026-01-01T01:00:00.000Z')
    expect(s.transition(r.id, 'cancelled')).toEqual({ ok: false, status: 'posted' })
  })

  it('skipped records reason; pending may be skipped', async () => {
    const s = await openStore()
    const [r] = await s.push([reply()], 'a') as any
    expect(s.transition(r.id, 'skipped', { skipReason: 'meh' }).ok).toBe(true)
    expect(s.list()[0].skipReason).toBe('meh')
  })

  it('edit works in pending/opened and shows in result', async () => {
    const s = await openStore()
    const [r] = await s.push([reply({ title: 't' })], 'a') as any
    expect(s.edit(r.id, 'new body', 'new title')).toEqual({ ok: true, status: 'pending' })
    const t = s.list()[0]
    expect(t.body).toBe('new body')
    expect(t.title).toBe('new title')
    expect(toResult(t)).toMatchObject({ finalBody: 'new body', finalTitle: 'new title' })
    s.transition(r.id, 'skipped')
    expect(s.edit(r.id, 'x')).toEqual({ ok: false, status: 'skipped' })
    expect(s.edit('nope', 'x')).toEqual({ ok: false, status: null })
  })

  it('sweep expires and purges old terminal tasks', async () => {
    const s = await openStore()
    await s.push([reply(), reply()], 'a')
    const [t1, t2] = s.list()
    s.transition(t2.id, 'skipped')
    clock = new Date('2026-01-04T00:00:00Z')
    expect(s.sweep()).toBe(1)
    expect(s.list().find((t) => t.id === t1.id)!.status).toBe('expired')
    clock = new Date('2026-02-10T00:00:00Z')
    expect(s.sweep()).toBe(2)
    expect(s.list()).toHaveLength(0)
  })

  it('resultsSince only returns later-updated terminal-or-changed tasks', async () => {
    const s = await openStore()
    await s.push([reply(), reply()], 'a')
    const [a, b] = s.list()
    clock = new Date('2026-01-01T02:00:00Z')
    s.transition(a.id, 'skipped')
    expect(s.resultsSince('2026-01-01T01:00:00Z').map((r) => r.id)).toEqual([a.id])
    expect(s.resultsSince().map((r) => r.id).sort()).toEqual([a.id, b.id].sort())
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

  it('serializes concurrent writes', async () => {
    const s = await openStore()
    await Promise.all(Array.from({ length: 10 }, () => s.push([reply()], 'a')))
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).tasks).toHaveLength(10)
  })
})
