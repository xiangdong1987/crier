import { describe, expect, it, vi } from 'vitest'
import { createPanelCompose, type PanelComposeDeps } from './panelCompose'

const IMG = { name: 'a.png', type: 'image/png', data: 'QUJD' }

function setup(over: Partial<PanelComposeDeps> = {}) {
  const timers: { fn: () => void; ms: number; live: boolean }[] = []
  const d = {
    connected: vi.fn(() => true),
    supports: vi.fn(() => true),
    draftPost: vi.fn(async () => ({ ok: true as const })),
    openTab: vi.fn(async () => 5 as number | undefined),
    load: vi.fn(async () => true as true | 'copied' | false),
    setTimer: vi.fn((fn: () => void, ms: number) => {
      const t = { fn, ms, live: true }
      timers.push(t)
      return () => { t.live = false }
    }),
    newId: () => 'p1',
    ...over,
  } as PanelComposeDeps & Record<string, ReturnType<typeof vi.fn>>
  return { d, timers, pc: createPanelCompose(d) }
}

/** setTimer that fires every timer straight away (for the open retry loop). */
const instant = () => vi.fn((fn: () => void, _ms: number) => { queueMicrotask(fn); return () => {} })

describe('panel compose: draft', () => {
  it('resolves with the body', async () => {
    const { d, pc } = setup()
    const p = pc.draft({ notes: 'ship it', images: ['AAA'] })
    await vi.waitFor(() => expect(d.draftPost).toHaveBeenCalledWith({ id: 'p1', notes: 'ship it', images: ['AAA'] }))
    pc.onDone({ type: 'draft_done', id: 'p1', ok: true, taskId: 't', body: 'Hello X' })
    expect(await p).toEqual({ ok: true, body: 'Hello X' })
  })

  it('maps refusal and failure', async () => {
    const a = setup()
    const pa = a.pc.draft({ notes: 'x', images: [] })
    await vi.waitFor(() => expect(a.d.draftPost).toHaveBeenCalled())
    a.pc.onDone({ type: 'draft_done', id: 'p1', ok: false, error: 'refused: off topic' })
    expect(await pa).toEqual({ ok: false, error: 'refused: off topic' })

    const b = setup()
    const pb = b.pc.draft({ notes: 'x', images: [] })
    await vi.waitFor(() => expect(b.d.draftPost).toHaveBeenCalled())
    b.pc.onDone({ type: 'draft_done', id: 'p1', ok: true })
    expect(await pb).toEqual({ ok: false, error: 'unknown error' })

    const c = setup({ draftPost: vi.fn(async () => ({ ok: false as const, error: 'offline' })) })
    expect(await c.pc.draft({ notes: 'x', images: [] })).toEqual({ ok: false, error: 'offline' })
    expect(c.timers.every((t) => !t.live)).toBe(true)
  })

  it('draftPost throwing is a failure, not a hang', async () => {
    const { pc } = setup({ draftPost: vi.fn(async () => { throw new Error('boom') }) })
    const r = await pc.draft({ notes: 'x', images: [] })
    expect(r.ok).toBe(false)
  })

  it('empty notes and no images: empty, nothing sent', async () => {
    const { d, pc } = setup()
    expect(await pc.draft({ notes: '  \n', images: [] })).toEqual({ ok: false, error: 'empty' })
    expect(d.draftPost).not.toHaveBeenCalled()
  })

  it('connected without the feature: update; offline still asks draftPost', async () => {
    const a = setup({ supports: vi.fn(() => false) })
    expect(await a.pc.draft({ notes: 'x', images: [] })).toEqual({ ok: false, error: 'update' })
    expect(a.d.supports).toHaveBeenCalledWith('draft_post')
    expect(a.d.draftPost).not.toHaveBeenCalled()

    const b = setup({ connected: vi.fn(() => false), supports: vi.fn(() => false), draftPost: vi.fn(async () => ({ ok: false as const, error: 'offline' })) })
    expect(await b.pc.draft({ notes: 'x', images: [] })).toEqual({ ok: false, error: 'offline' })
    expect(b.d.draftPost).toHaveBeenCalled()
  })

  it('a draft that never answers times out; a late answer is ignored', async () => {
    const { d, timers, pc } = setup()
    const p = pc.draft({ notes: 'x', images: [] })
    await vi.waitFor(() => expect(d.draftPost).toHaveBeenCalled())
    expect(timers[0].ms).toBe(100_000)
    timers[0].fn()
    expect(await p).toEqual({ ok: false, error: 'no answer from the local AI' })
    expect(() => pc.onDone({ type: 'draft_done', id: 'p1', ok: true, body: 'late' })).not.toThrow()
  })

  it('a draft nobody waits for is dropped', () => {
    const { pc } = setup()
    expect(() => pc.onDone({ type: 'draft_done', id: 'zzz', ok: true, body: 'x' })).not.toThrow()
  })
})

describe('panel compose: open', () => {
  it('fills X', async () => {
    const { d, pc } = setup()
    expect(await pc.open({ text: 'hi', images: [IMG] })).toEqual({ ok: true, filled: true })
    expect(d.openTab).toHaveBeenCalledWith('https://x.com/compose/post')
    expect(d.load).toHaveBeenCalledWith(5, { text: 'hi', images: [IMG] })
  })

  it('retries until the page answers', async () => {
    let n = 0
    const load = vi.fn(async () => { if (++n < 3) throw new Error('no receiver'); return true as const })
    const { pc } = setup({ load, setTimer: instant() })
    expect(await pc.open({ text: 'hi', images: [] })).toEqual({ ok: true, filled: true })
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('gives up after about 10 s', async () => {
    const load = vi.fn(async () => { throw new Error('no receiver') })
    const setTimer = instant()
    const { pc } = setup({ load, setTimer })
    expect(await pc.open({ text: 'hi', images: [] })).toEqual({ ok: false, error: 'could not open X' })
    expect(setTimer.mock.calls.every((c) => c[1] === 500)).toBe(true)
    expect(setTimer.mock.calls.length).toBe(20)
  })

  it('falls back to copy', async () => {
    const { pc } = setup({ load: vi.fn(async () => 'copied' as const) })
    expect(await pc.open({ text: 'hi', images: [] })).toEqual({ ok: true, filled: false })
  })

  it('a refused fill and a tab that did not open are errors', async () => {
    expect(await setup({ load: vi.fn(async () => false as const) }).pc.open({ text: 'hi', images: [] })).toEqual({ ok: false, error: 'could not open X' })
    expect(await setup({ openTab: vi.fn(async () => undefined) }).pc.open({ text: 'hi', images: [] })).toEqual({ ok: false, error: 'could not open X' })
    expect(await setup({ openTab: vi.fn(async () => { throw new Error('x') }) }).pc.open({ text: 'hi', images: [] })).toEqual({ ok: false, error: 'could not open X' })
  })
})
