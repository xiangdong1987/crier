import { describe, expect, it, vi } from 'vitest'
import { AuthError, NetworkError, type TaskSource } from '../core/source'
import type { Task } from '../core/task'
import { pollOnce, type PollStore, type Snapshot } from './poller'
import { memoryArea } from './testing'

const task = (id: string, status: Task['status'] = 'pending'): Task => ({
  id, kind: 'original', channel: 'x', body: `body ${id}`, title: null, community: null, sourceUrl: null,
  sourceSummary: null, status, expiresAt: '2030-01-01T00:00:00Z', openedAt: null, channelEnabled: true, dashboardUrl: null,
})

function storeOver(area = memoryArea()): PollStore & { cleared: number } {
  const s = {
    cleared: 0,
    async getSeen() { return ((await area.get('seenIds')).seenIds as string[] | undefined) ?? [] },
    async setSeen(ids: string[]) { await area.set({ seenIds: ids }) },
    async getSnapshot() { return ((await area.get('snap')).snap as Snapshot | undefined) ?? { tasks: [], authError: false } },
    async setSnapshot(v: Snapshot) { await area.set({ snap: v }) },
    async clearToken() { s.cleared++ },
  }
  return s
}
const sourceOf = (fn: () => Promise<Task[]>) => ({ listTasks: fn }) as unknown as TaskSource

describe('pollOnce', () => {
  it('notifies once for the same batch', async () => {
    const area = memoryArea()
    const notify = vi.fn(); const badge = vi.fn()
    const src = sourceOf(async () => [task('a'), task('b', 'opened')])
    await pollOnce(src, storeOver(area), notify, badge, 0)
    await pollOnce(src, storeOver(area), notify, badge, 0) // fresh store object = restarted worker
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0].message).toContain('body a')
    expect(badge).toHaveBeenLastCalledWith('1')
  })
  it('one new -> single notice, three new -> one merged notice', async () => {
    const area = memoryArea()
    const notify = vi.fn()
    let list = [task('a')]
    const src = sourceOf(async () => list)
    await pollOnce(src, storeOver(area), notify, vi.fn(), 0)
    list = [task('a'), task('b')]
    await pollOnce(src, storeOver(area), notify, vi.fn(), 0)
    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify.mock.calls[1][0].taskId).toBe('b')
    list = [task('a'), task('b'), task('c'), task('d'), task('e')]
    await pollOnce(src, storeOver(area), notify, vi.fn(), 0)
    expect(notify).toHaveBeenCalledTimes(3)
    expect(notify.mock.calls[2][0].message).toBe('3 new drafts')
  })
  it('keeps only the latest 500 seen ids', async () => {
    const area = memoryArea()
    const list = Array.from({ length: 600 }, (_, i) => task(`t${i}`))
    await pollOnce(sourceOf(async () => list), storeOver(area), vi.fn(), vi.fn(), 0)
    const seen = (await area.get('seenIds')).seenIds as string[]
    expect(seen).toHaveLength(500)
    expect(seen.at(-1)).toBe('t599')
  })
  it('AuthError -> badge !, no notify, token cleared', async () => {
    const store = storeOver(); const notify = vi.fn(); const badge = vi.fn()
    await pollOnce(sourceOf(async () => { throw new AuthError('x') }), store, notify, badge, 0)
    expect(badge).toHaveBeenCalledWith('!')
    expect(notify).not.toHaveBeenCalled()
    expect(store.cleared).toBe(1)
    expect((await store.getSnapshot()).authError).toBe(true)
  })
  it('network error keeps badge, records lastError, keeps tasks, does not throw', async () => {
    const area = memoryArea()
    await pollOnce(sourceOf(async () => [task('a')]), storeOver(area), vi.fn(), vi.fn(), 0)
    const notify = vi.fn(); const badge = vi.fn()
    const store = storeOver(area)
    await pollOnce(sourceOf(async () => { throw new NetworkError('down') }), store, notify, badge, 0)
    expect(badge).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
    const snap = await store.getSnapshot()
    expect(snap.lastError).toBe('down')
    expect(snap.tasks).toHaveLength(1)
  })
})
