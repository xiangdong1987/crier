import { describe, expect, it, vi } from 'vitest'
import { createNotificationClickHandler } from './panel'
import { pollOnce, type PollStore, type Snapshot } from './poller'
import { createSerialRunner } from './serial'
import { memoryArea } from './testing'
import type { Task } from '../core/task'
import type { TaskSource } from '../core/source'

const task = (id: string): Task => ({
  id, kind: 'original', channel: 'x', body: id, title: null, community: null, sourceUrl: null, sourceSummary: null,
  status: 'pending', expiresAt: '2030-01-01T00:00:00Z', openedAt: null, channelEnabled: true, dashboardUrl: null,
})

describe('createSerialRunner with pollOnce', () => {
  it('runs overlapping refreshes sequentially, notifies once, last snapshot wins', async () => {
    const area = memoryArea()
    const store: PollStore = {
      async getSeen() { return ((await area.get('s')).s as string[] | undefined) ?? [] },
      setSeen: (ids) => area.set({ s: ids }),
      async getSnapshot() { return ((await area.get('n')).n as Snapshot | undefined) ?? { tasks: [], authError: false } },
      setSnapshot: (v) => area.set({ n: v }),
      async clearToken() {},
    }
    let active = 0, maxActive = 0, calls = 0
    const results = [[task('a')], [task('a'), task('b')]]
    const source = {
      async listTasks() {
        active++; maxActive = Math.max(maxActive, active)
        const r = results[Math.min(calls++, 1)]
        await new Promise((res) => setTimeout(res, 10))
        active--
        return r
      },
    } as unknown as TaskSource
    const notify = vi.fn()
    const refresh = createSerialRunner(() => pollOnce(source, store, notify, vi.fn(), 0))
    await Promise.all([refresh(), refresh(), refresh()])
    expect(calls).toBe(2)
    expect(maxActive).toBe(1)
    expect(notify).toHaveBeenCalledTimes(2) // 'a' once, then 'b' once
    expect(notify.mock.calls.map((c) => c[0].taskId)).toEqual(['a', 'b'])
    expect((await store.getSnapshot()).tasks.map((t) => t.id)).toEqual(['a', 'b'])
  })
  it('persists seen ids before notifying', async () => {
    const order: string[] = []
    const store: PollStore = {
      async getSeen() { return [] },
      async setSeen() { order.push('seen') },
      async getSnapshot() { return { tasks: [], authError: false } },
      async setSnapshot() {},
      async clearToken() {},
    }
    await pollOnce({ listTasks: async () => [task('a')] } as unknown as TaskSource, store, () => { order.push('notify') }, vi.fn(), 0)
    expect(order).toEqual(['seen', 'notify'])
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
