import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUSY_MS, showToast } from './toast'

const box = () => document.documentElement.querySelector('div')?.shadowRoot?.querySelector('.box') ?? null

describe('showToast', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers(); document.documentElement.querySelectorAll(':scope > div').forEach((d) => d.remove()) })

  it('shows plain text and goes away after 8 s', () => {
    showToast('Filled')
    expect(box()?.textContent).toBe('Filled')
    expect(box()?.querySelector('.spin')).toBeNull()
    vi.advanceTimersByTime(8000)
    expect(box()).toBeNull()
  })

  it('a busy toast spins and stays until replaced, at most BUSY_MS', () => {
    showToast('Drafting…', document, 8000, { busy: true })
    expect(box()?.querySelector('.spin')).not.toBeNull()
    vi.advanceTimersByTime(30_000)
    expect(box()?.textContent).toBe('Drafting…')
    showToast('Done')
    expect(box()?.textContent).toBe('Done')
    expect(box()?.querySelector('.spin')).toBeNull()

    showToast('Drafting…', document, 8000, { busy: true })
    vi.advanceTimersByTime(BUSY_MS)
    expect(box()).toBeNull()
  })
})
