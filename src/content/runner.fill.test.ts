import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Task } from '../core/task'

const adapter = {
  fill: vi.fn(),
  baselineLinks: vi.fn(() => new Set<string>(['old'])),
  detectPublished: vi.fn(),
}
vi.mock('../platforms', () => ({ adapterFor: () => adapter }))
import { runOnPage } from './runner'

const task = { id: 't', kind: 'original', channel: 'reddit', body: 'B', title: null } as unknown as Task

function deps(deadline = 600_000) {
  let t = 0
  return {
    claim: vi.fn(async () => ({ task, deadline })),
    report: vi.fn(async (_u: string) => true),
    copy: vi.fn(async (_s: string) => {}),
    toast: vi.fn((_m: string) => {}),
    doc: document,
    now: () => t,
    sleep: async (ms: number) => { t += ms },
  }
}

beforeEach(() => {
  adapter.fill.mockReset()
  adapter.detectPublished.mockReset()
})

describe('runOnPage with a fillable page', () => {
  it('toasts, does not copy, reports the link once', async () => {
    adapter.fill.mockResolvedValue({ filled: true, missingTitle: false })
    adapter.detectPublished.mockReturnValueOnce(null).mockReturnValue('https://p/1')
    const d = deps()
    expect(await runOnPage(d)).toBe('reported')
    expect(d.copy).not.toHaveBeenCalled()
    expect(d.toast.mock.calls[0][0]).toMatch(/press send yourself/)
    expect(d.report).toHaveBeenCalledTimes(1)
    expect(d.report).toHaveBeenCalledWith('https://p/1')
    expect(adapter.detectPublished).toHaveBeenCalledWith(task, document, new Set(['old']))
  })

  it('appends the missing-title note', async () => {
    adapter.fill.mockResolvedValue({ filled: true, missingTitle: true })
    adapter.detectPublished.mockReturnValue(null)
    const d = deps(3000)
    await runOnPage(d)
    expect(d.toast.mock.calls[0][0]).toMatch(/Title is missing/)
  })

  it('retries fill until the input appears', async () => {
    adapter.fill
      .mockResolvedValueOnce({ filled: false, missingTitle: false })
      .mockResolvedValueOnce({ filled: false, missingTitle: false })
      .mockResolvedValue({ filled: true, missingTitle: false })
    adapter.detectPublished.mockReturnValue('u')
    const d = deps()
    expect(await runOnPage(d)).toBe('reported')
    expect(adapter.fill).toHaveBeenCalledTimes(3)
    expect(d.copy).not.toHaveBeenCalled()
  })

  it('times out without reporting', async () => {
    adapter.fill.mockResolvedValue({ filled: true, missingTitle: false })
    adapter.detectPublished.mockReturnValue(null)
    const d = deps(10_000)
    expect(await runOnPage(d)).toBe('timeout')
    expect(d.report).not.toHaveBeenCalled()
  })
})
