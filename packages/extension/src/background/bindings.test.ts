import { describe, expect, it } from 'vitest'
import { BIND_WINDOW_MS, createBindings } from './bindings'
import { memoryArea } from './testing'

describe('bindings', () => {
  it('claims within the window', async () => {
    const b = createBindings(memoryArea())
    await b.bindTab(7, 't1', 1000)
    expect(await b.claimTab(7, 1000 + BIND_WINDOW_MS - 1)).toEqual({ taskId: 't1', deadline: 1000 + BIND_WINDOW_MS })
  })
  it('expires after 10 minutes and clears', async () => {
    const area = memoryArea()
    const b = createBindings(area)
    await b.bindTab(7, 't1', 1000)
    expect(await b.claimTab(7, 1000 + BIND_WINDOW_MS + 1)).toBeNull()
    expect(await b.claimTab(7, 1001)).toBeNull()
  })
  it('unbind and unknown tabs return null', async () => {
    const b = createBindings(memoryArea())
    await b.bindTab(7, 't1', 0)
    await b.unbindTab(7)
    expect(await b.claimTab(7, 1)).toBeNull()
    expect(await b.claimTab(99, 1)).toBeNull()
  })
  it('survives a restart (state lives in the storage area)', async () => {
    const area = memoryArea()
    await createBindings(area).bindTab(3, 'x', 0)
    expect((await createBindings(area).claimTab(3, 5))?.taskId).toBe('x')
  })
  it('markFilled stores the first fill state; later calls do not overwrite it', async () => {
    const b = createBindings(memoryArea())
    await b.bindTab(7, 't1', 0)
    await b.markFilled(7, 'https://x.com/intent/post', ['a'], 1)
    await b.markFilled(7, 'https://x.com/home', ['b'], 2)
    expect(await b.claimTab(7, 3)).toEqual({
      taskId: 't1', deadline: BIND_WINDOW_MS, filled: true, startUrl: 'https://x.com/intent/post', baseline: ['a'],
    })
  })
  it('markFilled ignores unbound or expired tabs; rebinding resets the fill state', async () => {
    const b = createBindings(memoryArea())
    await b.markFilled(9, 'u', [], 0)
    expect(await b.claimTab(9, 0)).toBeNull()
    await b.bindTab(7, 't1', 0)
    await b.markFilled(7, 'u', ['a'], BIND_WINDOW_MS + 1)
    expect((await b.claimTab(7, 1))?.filled).toBeUndefined()
    await b.bindTab(7, 't1', 0)
    await b.markFilled(7, 'u', ['a'], 1)
    await b.bindTab(7, 't1', 2)
    expect((await b.claimTab(7, 3))?.filled).toBeUndefined()
  })

  it('tabsFor lists the live tabs bound to a task', async () => {
    const b = createBindings(memoryArea())
    await b.bindTab(1, 'a', 0)
    await b.bindTab(2, 'b', 0)
    await b.bindTab(3, 'a', 0)
    expect(await b.tabsFor('a', 1000)).toEqual([1, 3])
    expect(await b.tabsFor('a', BIND_WINDOW_MS + 1)).toEqual([])
  })
})
