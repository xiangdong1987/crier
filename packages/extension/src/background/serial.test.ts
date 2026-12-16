import { describe, expect, it, vi } from 'vitest'
import { createNotificationClickHandler } from './panel'
import { applySnapshot, type SnapshotStore, type Snapshot } from './snapshot'
import { createSerialRunner } from './serial'
import { memoryArea } from './testing'
import type { StoredTask } from '@crier/protocol'
import { mkTask } from '../core/testing'

const task = (id: string): StoredTask => mkTask({ id, body: id })

describe('createSerialRunner with applySnapshot', () => {
  it('runs overlapping snapshot writes sequentially, notifies once per task, last snapshot wins', async () => {
    const area = memoryArea()
    let active = 0, maxActive = 0
    const store: SnapshotStore = {
      async getSeen() { return ((await area.get('s')).s as string[] | undefined) ?? [] },
      setSeen: (ids) => area.set({ s: ids }),
      async setSnapshot(v) {
        active++; maxActive = Math.max(maxActive, active)
        await new Promise((res) => setTimeout(res, 10))
        active--
        await area.set({ n: v })
      },
    }
    const notify = vi.fn()
    let latest = [task('a')]
    const run = createSerialRunner(() => applySnapshot(latest, store, notify, vi.fn()))
    const first = run()
    latest = [task('a'), task('b')]
    await Promise.all([first, run(), run()])
    expect(maxActive).toBe(1)
    expect(notify.mock.calls.map((c) => c[0].taskId)).toEqual(['a', 'b'])
    expect(((await area.get('n')).n as Snapshot).tasks.map((t) => t.id)).toEqual(['a', 'b'])
  })
})

describe('notification click', () => {
  it('opens the side panel synchronously with the cached window id', () => {
    const open = vi.fn(async () => {})
    createNotificationClickHandler(() => 9, { open })()
    expect(open).toHaveBeenCalledWith({ windowId: 9 })
  })
  it('does nothing without a window id or side panel', () => {
    const open = vi.fn()
    createNotificationClickHandler(() => undefined, { open })()
    createNotificationClickHandler(() => 1, undefined)()
    expect(open).not.toHaveBeenCalled()
  })
})
