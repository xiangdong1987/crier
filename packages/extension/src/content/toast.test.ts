import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUSY_MS, showToast } from './toast'

const box = () => document.documentElement.querySelector('div')?.shadowRoot?.querySelector('.box') ?? null
const text = () => box()?.querySelector('.inner > span:last-child')?.textContent

describe('showToast', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.runOnlyPendingTimers(); vi.useRealTimers(); document.documentElement.querySelectorAll(':scope > div').forEach((d) => d.remove()) })

  it('shows plain text and goes away after 8 s', () => {
    showToast('Filled')
    expect(text()).toBe('Filled')
    expect(box()?.querySelector('.ring')).toBeNull()
    expect(box()?.querySelector('.check')).toBeNull()
    vi.advanceTimersByTime(8000)
    expect(box()).toBeNull()
  })

  it('a busy toast glows and stays until replaced, at most BUSY_MS', () => {
    showToast('Drafting…', document, 8000, { kind: 'busy' })
    expect(box()?.classList.contains('busy')).toBe(true)
    expect(box()?.querySelector('.ring')).not.toBeNull()
    expect(box()?.querySelector('.dot')).not.toBeNull()
    expect(box()?.querySelector('.shim')?.textContent).toBe('Drafting…')
    vi.advanceTimersByTime(30_000)
    expect(text()).toBe('Drafting…')

    showToast('Drafting…', document, 8000, { kind: 'busy' })
    vi.advanceTimersByTime(BUSY_MS)
    expect(box()).toBeNull()
  })

  it('an ok toast replacing a busy one settles in place with a check', () => {
    showToast('Drafting…', document, 8000, { kind: 'busy' })
    showToast('Done', document, 8000, { kind: 'ok' })
    expect(text()).toBe('Done')
    expect(box()?.classList.contains('settle')).toBe(true)
    expect(box()?.classList.contains('ok')).toBe(true)
    expect(box()?.querySelector('.check')).not.toBeNull()
    expect(box()?.querySelector('.dot')).toBeNull()
    expect(document.documentElement.querySelectorAll(':scope > div')).toHaveLength(1)

    showToast('Again')
    expect(box()?.classList.contains('settle')).toBe(false)
  })
})
