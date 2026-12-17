import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoredTask } from '@crier/protocol'

const adapter = {
  fill: vi.fn(),
  baselineLinks: vi.fn(() => new Set<string>(['old'])),
  detectPublished: vi.fn(),
}
vi.mock('../platforms', () => ({ adapterFor: () => adapter }))
import { runOnPage } from './runner'

const task = { id: 't', kind: 'original', channel: 'reddit', body: 'B', title: null } as unknown as StoredTask

function deps(deadline = 600_000, claimed: { filled?: boolean; baseline?: string[] } = {}) {
  let t = 0
  return {
    claim: vi.fn(async () => ({ task, deadline, ...claimed })),
    markFilled: vi.fn(async (_b: string[]) => {}),
    report: vi.fn(async (_u: string) => true),
    copy: vi.fn(async (_s: string) => {}),
    image: vi.fn(async (_i: number) => ({ mime: 'image/png', chunks: ['AA=='] }) as { mime: string; chunks: string[] } | null),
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

  it('records the fill and its baseline once', async () => {
    adapter.fill.mockResolvedValue({ filled: true, missingTitle: false })
    adapter.detectPublished.mockReturnValue(null)
    const d = deps(3000)
    await runOnPage(d)
    expect(d.markFilled).toHaveBeenCalledTimes(1)
    expect(d.markFilled).toHaveBeenCalledWith(['old'])
  })

  it('on a later page load of the same tab: no fill, no copy, no toast, stored baseline reused', async () => {
    adapter.detectPublished.mockReturnValue('https://p/2')
    const d = deps(600_000, { filled: true, baseline: ['first'] })
    expect(await runOnPage(d)).toBe('reported')
    expect(adapter.fill).not.toHaveBeenCalled()
    expect(d.copy).not.toHaveBeenCalled()
    expect(d.markFilled).not.toHaveBeenCalled()
    expect(d.toast.mock.calls.map((c) => c[0])).toEqual(['Link reported.'])
    expect(adapter.detectPublished).toHaveBeenCalledWith(task, document, new Set(['first']))
  })

  it('fill throwing is treated as not filled and falls back to copy', async () => {
    adapter.fill.mockRejectedValue(new Error('page changed'))
    adapter.detectPublished.mockReturnValue(null)
    const d = deps(60_000)
    expect(await runOnPage(d)).toBe('timeout')
    expect(adapter.fill.mock.calls.length).toBeGreaterThan(1)
    expect(d.copy).toHaveBeenCalledWith('B')
  })

  it('with a waitHint: shows the hint, keeps waiting past 15 s, fills once the editor appears', async () => {
    const a = adapter as typeof adapter & { waitHint?: string }
    a.waitHint = 'xhsUploadFirst'
    try {
      let calls = 0
      adapter.fill.mockImplementation(async () => (++calls > 120 ? { filled: true, missingTitle: false } : { filled: false, missingTitle: false }))
      adapter.detectPublished.mockReturnValue(null)
      const d = deps(600_000)
      await runOnPage(d)
      expect(calls).toBeGreaterThan(120)
      expect(d.copy).not.toHaveBeenCalled()
      const toasts = d.toast.mock.calls.map((c) => c[0])
      expect(toasts[0]).toMatch(/upload an image/i)
      expect(toasts[1]).toMatch(/press send yourself/)
      expect(toasts).toHaveLength(2)
    } finally {
      delete a.waitHint
    }
  })

  it('runs prepare first and hands its options to fill', async () => {
    const a = adapter as typeof adapter & { prepare?: unknown }
    a.prepare = vi.fn(async (_t: unknown, ctx: { image(i: number): Promise<unknown> }) => {
      expect(await ctx.image(0)).toEqual({ mime: 'image/png', chunks: ['AA=='] })
      return { ok: true, replaceBody: 'card' }
    })
    try {
      adapter.fill.mockResolvedValue({ filled: true, missingTitle: false })
      adapter.detectPublished.mockReturnValue(null)
      const d = deps(3000)
      await runOnPage(d)
      expect(a.prepare).toHaveBeenCalledTimes(1)
      expect(d.image).toHaveBeenCalledWith(0)
      expect(adapter.fill).toHaveBeenCalledWith(task, document, { replaceBody: 'card' })
    } finally {
      delete a.prepare
    }
  })

  it('a failed or throwing prepare shows the failure hint once, then waits for the inputs as usual', async () => {
    const a = adapter as typeof adapter & { prepare?: unknown; waitHint?: string; prepareFailHint?: string }
    a.waitHint = 'xhsUploadFirst'
    a.prepareFailHint = 'xhsAutoImageFailed'
    for (const prepare of [vi.fn(async () => ({ ok: false })), vi.fn(async () => { throw new Error('page changed') })]) {
      a.prepare = prepare
      let calls = 0
      adapter.fill.mockImplementation(async () => (++calls > 3 ? { filled: true, missingTitle: false } : { filled: false, missingTitle: false }))
      adapter.detectPublished.mockReturnValue(null)
      const d = deps(3000)
      await runOnPage(d)
      const toasts = d.toast.mock.calls.map((c) => c[0])
      expect(toasts[0]).toMatch(/Could not add images automatically/)
      expect(toasts[1]).toMatch(/press send yourself/)
      expect(toasts).toHaveLength(2)
      expect(adapter.fill.mock.calls.at(-1)).toEqual([task, document, {}])
    }
    delete a.prepare
    delete a.waitHint
    delete a.prepareFailHint
  })

  it('never rejects, even when the background is unreachable', async () => {
    const d = deps()
    d.claim.mockRejectedValue(new Error('no receiver'))
    await expect(runOnPage(d)).resolves.toBe('error')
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
