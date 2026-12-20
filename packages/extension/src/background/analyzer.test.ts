import { describe, expect, it, vi } from 'vitest'
import { createAnalyzer, statusIdOf, type AnalyzerDeps } from './analyzer'

const POST = { sourceUrl: 'https://x.com/SpaceX/status/2134363928826159404', author: 'SpaceX', text: 'Starship', stats: '14143 likes' }

function setup(over: Partial<AnalyzerDeps> = {}) {
  const timers: { fn: () => void; ms: number; live: boolean }[] = []
  const d = {
    connected: vi.fn(() => true),
    supports: vi.fn(() => true),
    analyzePost: vi.fn(async () => ({ ok: true as const })),
    getTarget: vi.fn(async () => POST as typeof POST | null),
    toast: vi.fn(async () => {}),
    openTab: vi.fn(async () => 7 as number | undefined),
    waitLoaded: vi.fn(async () => true),
    readStatus: vi.fn(async () => POST as typeof POST | null),
    closeTab: vi.fn(async () => {}),
    setTimer: vi.fn((fn: () => void, ms: number) => {
      const t = { fn, ms, live: true }
      timers.push(t)
      return () => { t.live = false }
    }),
    newId: () => 'a1',
    ...over,
  } as AnalyzerDeps & Record<string, ReturnType<typeof vi.fn>>
  return { d, timers, an: createAnalyzer(d) }
}

/** setTimer that fires straight away (for retry sleeps), still tracked so a pending wait can be cancelled. */
const instant = () => vi.fn((fn: () => void, ms: number) => { if (ms < 60_000) queueMicrotask(fn); return () => {} })

describe('statusIdOf', () => {
  it('takes the post id from x.com and twitter.com links only', () => {
    expect(statusIdOf('https://x.com/SpaceX/status/2134363928826159404?s=20')).toBe('2134363928826159404')
    expect(statusIdOf('https://twitter.com/a/status/12/photo/1')).toBe('12')
    expect(statusIdOf('https://mobile.x.com/a/status/12')).toBe('12')
    expect(statusIdOf('https://x.com/SpaceX')).toBeNull()
    expect(statusIdOf('https://evil.com/a/status/12')).toBeNull()
    expect(statusIdOf('not a link')).toBeNull()
  })
})

describe('analyzer: analyze', () => {
  it('sends the post and resolves with the note when the daemon is done', async () => {
    const { d, an } = setup()
    const p = an.analyze(POST)
    await vi.waitFor(() => expect(d.analyzePost).toHaveBeenCalledWith({ id: 'a1', ...POST }))
    an.onDone({ type: 'draft_done', id: 'a1', ok: true, note: 'analyses/x.md' })
    expect(await p).toEqual({ ok: true, note: 'analyses/x.md' })
  })

  it('passes on a failure, with the note when one was saved', async () => {
    const { d, an } = setup()
    const p = an.analyze(POST)
    await vi.waitFor(() => expect(d.analyzePost).toHaveBeenCalled())
    an.onDone({ type: 'draft_done', id: 'a1', ok: false, note: 'analyses/x.md', error: 'patterns file was not updated' })
    expect(await p).toEqual({ ok: false, note: 'analyses/x.md', error: 'patterns file was not updated' })
  })

  it('asks for an update when the daemon is too old, and passes on a refusal', async () => {
    expect(await setup({ supports: vi.fn(() => false) }).an.analyze(POST)).toEqual({ ok: false, error: 'update' })
    const r = setup({ analyzePost: vi.fn(async () => ({ ok: false as const, error: 'set a notes folder first' })) })
    expect(await r.an.analyze(POST)).toEqual({ ok: false, error: 'set a notes folder first' })
    expect(r.timers.every((t) => !t.live)).toBe(true)
  })

  it('gives up after its wait, longer than two AI calls', async () => {
    const { timers, an } = setup()
    const p = an.analyze(POST)
    await vi.waitFor(() => expect(timers).toHaveLength(1))
    expect(timers[0].ms).toBeGreaterThan(300_000)
    timers[0].fn()
    expect(await p).toEqual({ ok: false, error: 'no answer from the local AI' })
  })

  it('ignores draft_done for other requests', () => {
    const { an } = setup()
    expect(() => an.onDone({ type: 'draft_done', id: 'zz', ok: true, taskId: 't' })).not.toThrow()
  })
})

describe('analyzer: from a link', () => {
  it('reads the post in a background tab, closes it, then analyzes', async () => {
    const { d, an } = setup({ setTimer: instant() })
    const p = an.fromLink('https://x.com/SpaceX/status/2134363928826159404?s=20')
    await vi.waitFor(() => expect(d.analyzePost).toHaveBeenCalledWith({ id: 'a1', ...POST }))
    expect(d.openTab).toHaveBeenCalledWith('https://x.com/SpaceX/status/2134363928826159404')
    expect(d.readStatus).toHaveBeenCalledWith(7, '2134363928826159404')
    expect(d.closeTab).toHaveBeenCalledWith(7)
    an.onDone({ type: 'draft_done', id: 'a1', ok: true, note: 'analyses/x.md' })
    expect(await p).toEqual({ ok: true, note: 'analyses/x.md' })
  })

  it('retries while the page has no content script or the post is not rendered yet', async () => {
    const readStatus = vi.fn()
      .mockRejectedValueOnce(new Error('no receiver'))
      .mockResolvedValueOnce(null)
      .mockResolvedValue(POST)
    const { d, an } = setup({ setTimer: instant(), readStatus })
    void an.fromLink(POST.sourceUrl)
    await vi.waitFor(() => expect(d.analyzePost).toHaveBeenCalled())
    expect(readStatus).toHaveBeenCalledTimes(3)
  })

  it('refuses a link that is not a post, and closes the tab when the post never shows', async () => {
    const a = setup()
    expect(await a.an.fromLink('https://x.com/SpaceX')).toEqual({ ok: false, error: 'bad_link' })
    expect(a.d.openTab).not.toHaveBeenCalled()

    const b = setup({ setTimer: instant(), readStatus: vi.fn(async () => null) })
    expect(await b.an.fromLink(POST.sourceUrl)).toEqual({ ok: false, error: 'not_found' })
    expect(b.d.closeTab).toHaveBeenCalledWith(7)
    expect(b.d.analyzePost).not.toHaveBeenCalled()
  })

  it('asks for an update before opening a tab', async () => {
    const { d, an } = setup({ supports: vi.fn(() => false) })
    expect(await an.fromLink(POST.sourceUrl)).toEqual({ ok: false, error: 'update' })
    expect(d.openTab).not.toHaveBeenCalled()
  })
})

describe('analyzer: right-click', () => {
  it('reads the post with its counts, shows progress, then where the note went', async () => {
    const { d, an } = setup()
    const p = an.onMenu(3)
    await vi.waitFor(() => expect(d.analyzePost).toHaveBeenCalled())
    expect(d.getTarget).toHaveBeenCalledWith(3)
    expect(d.toast).toHaveBeenLastCalledWith(3, expect.any(String), 'busy')
    an.onDone({ type: 'draft_done', id: 'a1', ok: true, note: 'analyses/x.md' })
    await p
    expect(d.toast).toHaveBeenLastCalledWith(3, expect.stringContaining('analyses/x.md'), 'ok')
  })

  it('says so when there is no post, no content script, or the analysis fails', async () => {
    const a = setup({ getTarget: vi.fn(async () => null) })
    await a.an.onMenu(3)
    expect(a.d.analyzePost).not.toHaveBeenCalled()
    expect(a.d.toast).toHaveBeenCalledTimes(1)

    const b = setup({ getTarget: vi.fn(async () => { throw new Error('no receiver') }) })
    await b.an.onMenu(3)
    expect(b.d.toast).toHaveBeenCalledTimes(1)

    const c = setup({ analyzePost: vi.fn(async () => ({ ok: false as const, error: 'set a notes folder first' })) })
    await c.an.onMenu(3)
    expect(c.d.toast).toHaveBeenLastCalledWith(3, expect.stringContaining('set a notes folder first'))
  })
})
