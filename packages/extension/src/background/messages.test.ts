import { describe, expect, it, vi } from 'vitest'
import { adapterFor } from '../platforms'
import { RejectedError, type TaskSource } from '../core/source'
import type { Task } from '../core/task'
import { createBindings } from './bindings'
import { createMessageHandler } from './messages'
import { memoryArea } from './testing'

const task = (id: string, channel = 'x'): Task => ({
  id, kind: 'original', channel, body: 'hello', title: null, community: null, sourceUrl: null,
  sourceSummary: null, status: 'pending', expiresAt: '2030-01-01T00:00:00Z', openedAt: null, channelEnabled: true, dashboardUrl: null,
})

function setup(source: Partial<TaskSource> = {}, tasks: Task[] = [task('t1')]) {
  const bindings = createBindings(memoryArea())
  const src = {
    markOpened: vi.fn(async () => {}), reportLink: vi.fn(async () => {}),
    reject: vi.fn(async () => {}), editText: vi.fn(async () => {}), ...source,
  } as unknown as TaskSource
  const refresh = vi.fn(async () => {})
  const openTab = vi.fn(async () => 42 as number | undefined)
  const conn = {
    state: vi.fn(() => 'connected' as const),
    connect: vi.fn(async () => {}),
    pair: vi.fn(async () => ({ ok: true })),
    unpair: vi.fn(async () => {}),
  }
  let now = 1000
  const handle = createMessageHandler({
    source: src, conn,
    getSnapshot: async () => ({ tasks }),
    refresh, bindings, openTab, now: () => now,
  })
  return { handle, src, refresh, openTab, bindings, conn, setNow: (n: number) => { now = n } }
}

describe('task:open', () => {
  it('marks opened, opens the adapter target and binds the tab', async () => {
    const s = setup()
    const r = await s.handle({ type: 'task:open', taskId: 't1', reopen: false })
    expect(r).toEqual({ ok: true })
    expect(s.src.markOpened).toHaveBeenCalledWith('t1')
    expect(s.openTab).toHaveBeenCalledTimes(1)
    expect((s.openTab.mock.calls as unknown[][])[0][0]).toBe(adapterFor('x').buildTarget(task('t1')))
    expect((await s.bindings.claimTab(42, 1001))?.taskId).toBe('t1')
  })
  it('does not open a tab when markOpened is rejected', async () => {
    const s = setup({ markOpened: vi.fn(async () => { throw new RejectedError('expired') }) })
    const r = await s.handle({ type: 'task:open', taskId: 't1', reopen: false })
    expect(r).toEqual({ ok: false, error: 'expired' })
    expect(s.openTab).not.toHaveBeenCalled()
  })
  it('a task with no page to open fails before markOpened', async () => {
    const s = setup({}, [{ ...task('t1', 'other'), kind: 'reply' }])
    const r = (await s.handle({ type: 'task:open', taskId: 't1', reopen: false })) as { ok: boolean }
    expect(r.ok).toBe(false)
    expect(s.src.markOpened).not.toHaveBeenCalled()
    expect(s.openTab).not.toHaveBeenCalled()
  })
  it('reopen skips markOpened', async () => {
    const s = setup()
    await s.handle({ type: 'task:open', taskId: 't1', reopen: true })
    expect(s.src.markOpened).not.toHaveBeenCalled()
    expect(s.openTab).toHaveBeenCalled()
  })
})

const onX = (id: number, url = 'https://x.com/home') => ({ tab: { id }, url })

describe('tab:claim', () => {
  it('returns null for unbound tabs', async () => {
    const s = setup()
    expect(await s.handle({ type: 'tab:claim' }, onX(5))).toEqual({ task: null })
  })
  it('returns null when the sender page is not on the task platform', async () => {
    const s = setup()
    await s.bindings.bindTab(42, 't1', 1000)
    expect(await s.handle({ type: 'tab:claim' }, onX(42, 'https://www.reddit.com/'))).toEqual({ task: null })
    expect(await s.handle({ type: 'tab:claim' }, { tab: { id: 42 } })).toEqual({ task: null })
  })
  it('after tab:filled, later claims return the stored fill state', async () => {
    const s = setup()
    await s.bindings.bindTab(42, 't1', 1000)
    const first = (await s.handle({ type: 'tab:claim' }, onX(42))) as Record<string, unknown>
    expect(first.filled).toBe(false)
    await s.handle({ type: 'tab:filled', baseline: ['https://x.com/me/status/1'] }, onX(42, 'https://x.com/intent/post'))
    const again = (await s.handle({ type: 'tab:claim' }, onX(42))) as Record<string, unknown>
    expect(again).toMatchObject({ filled: true, baseline: ['https://x.com/me/status/1'] })
  })
  it('tab:filled from a page off the task platform is ignored', async () => {
    const s = setup()
    await s.bindings.bindTab(42, 't1', 1000)
    await s.handle({ type: 'tab:filled', baseline: [] }, onX(42, 'https://evil.example.com/'))
    expect((await s.bindings.claimTab(42, 1001))?.filled).toBeUndefined()
  })
  it('returns the task for a bound tab, null once expired or task gone', async () => {
    const s = setup()
    await s.handle({ type: 'task:open', taskId: 't1', reopen: true })
    const r = (await s.handle({ type: 'tab:claim' }, onX(42))) as { task: Task; deadline: number }
    expect(r.task.id).toBe('t1')
    expect(r.deadline).toBe(1000 + 600000)
    s.setNow(1000 + 600001)
    expect(await s.handle({ type: 'tab:claim' }, onX(42))).toEqual({ task: null })
    const gone = setup({}, [])
    await gone.bindings.bindTab(9, 'zzz', 1000)
    expect(await gone.handle({ type: 'tab:claim' }, onX(9))).toEqual({ task: null })
  })
})

describe('tab:published', () => {
  it('reports link, unbinds and refreshes', async () => {
    const s = setup()
    await s.bindings.bindTab(42, 't1', 1000)
    await s.handle({ type: 'tab:published', url: 'https://x.com/a/status/1' }, onX(42))
    expect(s.src.reportLink).toHaveBeenCalledWith('t1', 'https://x.com/a/status/1')
    expect(await s.bindings.claimTab(42, 1001)).toBeNull()
    expect(s.refresh).toHaveBeenCalled()
  })
  it('gives up silently when rejected', async () => {
    const s = setup({ reportLink: vi.fn(async () => { throw new RejectedError('has link') }) })
    await s.bindings.bindTab(42, 't1', 1000)
    await expect(s.handle({ type: 'tab:published', url: 'u' }, onX(42))).resolves.toEqual({ ok: false })
    expect(s.src.reportLink).toHaveBeenCalledTimes(1)
    expect(await s.bindings.claimTab(42, 1001)).toBeNull()
  })
  it('ignores tabs without a binding', async () => {
    const s = setup()
    await s.handle({ type: 'tab:published', url: 'u' }, onX(1))
    expect(s.src.reportLink).not.toHaveBeenCalled()
  })
  it('ignores reports from a page off the task platform', async () => {
    const s = setup()
    await s.bindings.bindTab(42, 't1', 1000)
    expect(await s.handle({ type: 'tab:published', url: 'u' }, onX(42, 'https://example.com/'))).toEqual({ ok: false })
    expect(s.src.reportLink).not.toHaveBeenCalled()
  })
})

describe('misc', () => {
  it('tasks:get returns the snapshot and the connection state', async () => {
    const s = setup()
    expect(await s.handle({ type: 'tasks:get' })).toEqual({ state: 'connected', tasks: [task('t1')] })
  })
  it('conn:state reports the state and kicks a connect', async () => {
    const s = setup()
    expect(await s.handle({ type: 'conn:state' })).toEqual({ state: 'connected' })
    expect(s.conn.connect).toHaveBeenCalled()
  })
  it('conn:pair and conn:unpair go to the connection', async () => {
    const s = setup()
    expect(await s.handle({ type: 'conn:pair', code: '123456' })).toEqual({ ok: true })
    expect(s.conn.pair).toHaveBeenCalledWith('123456')
    expect(await s.handle({ type: 'conn:unpair' })).toEqual({ ok: true })
    expect(s.conn.unpair).toHaveBeenCalled()
  })
  it('task:reject / task:edit / task:link report daemon errors', async () => {
    const s = setup({ reject: vi.fn(async () => { throw new RejectedError('cannot skip task in status posted') }) })
    expect(await s.handle({ type: 'task:reject', taskId: 't1' })).toEqual({ ok: false, error: 'cannot skip task in status posted' })
    expect(await s.handle({ type: 'task:edit', taskId: 't1', body: 'b' })).toEqual({ ok: true })
    expect(s.src.editText).toHaveBeenCalledWith('t1', 'b', undefined)
  })
})
