import { describe, expect, it, vi } from 'vitest'
import { createNotificationClickHandler, createWindowTracker, enableActionClickOpens } from './panel'
import { memoryArea } from './testing'

describe('enableActionClickOpens', () => {
  it('makes the toolbar icon open the side panel', async () => {
    const setPanelBehavior = vi.fn(async () => {})
    await enableActionClickOpens({ open: vi.fn(), setPanelBehavior })
    expect(setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true })
  })
  it('does nothing when the API is missing', async () => {
    await expect(enableActionClickOpens(undefined)).resolves.toBeUndefined()
    await expect(enableActionClickOpens({ open: vi.fn() })).resolves.toBeUndefined()
  })
})

describe('window tracker', () => {
  it('persists the last window and restores it after a restart', async () => {
    const area = memoryArea()
    const a = createWindowTracker(area)
    expect(a.get()).toBeUndefined()
    await a.set(7)
    expect(a.get()).toBe(7)
    const b = createWindowTracker(area)
    await b.load()
    expect(b.get()).toBe(7)
  })
  it('load does not overwrite a window seen meanwhile', async () => {
    const area = memoryArea()
    await createWindowTracker(area).set(7)
    const b = createWindowTracker(area)
    const loading = b.load()
    await b.set(9)
    await loading
    expect(b.get()).toBe(9)
  })
})

describe('notification click', () => {
  it('opens the panel synchronously when the window is known, does nothing otherwise', () => {
    const open = vi.fn()
    createNotificationClickHandler(() => 3, { open })()
    expect(open).toHaveBeenCalledWith({ windowId: 3 })
    const open2 = vi.fn()
    createNotificationClickHandler(() => undefined, { open: open2 })()
    expect(open2).not.toHaveBeenCalled()
  })
})
