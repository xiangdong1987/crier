import { describe, expect, it, vi } from 'vitest'
import type { StoredTask } from '@crier/protocol'
import { mkTask } from '../core/testing'
import { applySnapshot, type SnapshotStore, type Snapshot } from './snapshot'
import { memoryArea } from './testing'

const task = (id: string, status: StoredTask['status'] = 'pending'): StoredTask => mkTask({ id, body: `body ${id}`, status })

function storeOver(area = memoryArea()): SnapshotStore {
  return {
    async getSeen() { return ((await area.get('seenIds')).seenIds as string[] | undefined) ?? [] },
    async setSeen(ids: string[]) { await area.set({ seenIds: ids }) },
    async setSnapshot(v: Snapshot) { await area.set({ snap: v }) },
  }
}

describe('applySnapshot', () => {
  it('stores the snapshot, sets the badge and notifies once for the same pending task', async () => {
    const area = memoryArea()
    const notify = vi.fn(); const badge = vi.fn()
    const tasks = [task('a'), task('b', 'opened')]
    await applySnapshot(tasks, storeOver(area), notify, badge)
    await applySnapshot(tasks, storeOver(area), notify, badge) // fresh store object = restarted worker
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0].message).toContain('body a')
    expect(badge).toHaveBeenLastCalledWith('1')
    expect(((await area.get('snap')).snap as Snapshot).tasks.map((t) => t.id)).toEqual(['a', 'b'])
  })
  it('one new -> single notice, three new -> one merged notice', async () => {
    const area = memoryArea()
    const notify = vi.fn()
    await applySnapshot([task('a')], storeOver(area), notify, vi.fn())
    await applySnapshot([task('a'), task('b')], storeOver(area), notify, vi.fn())
    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify.mock.calls[1][0].taskId).toBe('b')
    await applySnapshot([task('a'), task('b'), task('c'), task('d'), task('e')], storeOver(area), notify, vi.fn())
    expect(notify).toHaveBeenCalledTimes(3)
    expect(notify.mock.calls[2][0].message).toBe('3 new drafts')
  })
  it('keeps only the latest 500 seen ids', async () => {
    const area = memoryArea()
    const list = Array.from({ length: 600 }, (_, i) => task(`t${i}`))
    await applySnapshot(list, storeOver(area), vi.fn(), vi.fn())
    const seen = (await area.get('seenIds')).seenIds as string[]
    expect(seen).toHaveLength(500)
    expect(seen.at(-1)).toBe('t599')
  })
  it('persists seen ids before notifying', async () => {
    const order: string[] = []
    const store: SnapshotStore = {
      async getSeen() { return [] },
      async setSeen() { order.push('seen') },
      async setSnapshot() {},
    }
    await applySnapshot([task('a')], store, () => { order.push('notify') }, vi.fn())
    expect(order).toEqual(['seen', 'notify'])
  })
})
