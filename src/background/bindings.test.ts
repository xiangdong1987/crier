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
})
