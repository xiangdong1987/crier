import { describe, expect, it, vi } from 'vitest'
import { createComposeMenu, type ComposeMenuDeps } from './composeMenu'

type Read = { notes: string; images: string[]; skipped: number } | null

function setup(over: Partial<ComposeMenuDeps> = {}) {
  const d = {
    read: vi.fn(async () => ({ notes: 'ship it', images: ['AAA'], skipped: 0 }) as Read),
    connected: vi.fn(() => true),
    supports: vi.fn(() => true),
    draftPost: vi.fn(async () => ({ ok: true as const })),
    fill: vi.fn(async () => true as true | 'copied' | false),
    openTab: vi.fn(async () => {}),
    toast: vi.fn(async () => {}),
    newId: () => 'c1',
    setTimer: vi.fn(() => () => {}),
    ...over,
  } as ComposeMenuDeps & Record<string, ReturnType<typeof vi.fn>>
  return { d, menu: createComposeMenu(d) }
}

describe('compose menu', () => {
  it('old daemon: asks to update', async () => {
    const { d, menu } = setup({ supports: vi.fn(() => false) })
    await menu.onClick(7)
    expect(d.supports).toHaveBeenCalledWith('draft_post')
    expect(d.read).not.toHaveBeenCalled()
    expect(d.draftPost).not.toHaveBeenCalled()
    expect(d.toast).toHaveBeenCalledWith(7, expect.stringMatching(/update Crier|更新 Crier/i))
  })

  it('not a composer: says so; no content script: asks to reload', async () => {
    const a = setup({ read: vi.fn(async () => null as Read) })
    await a.menu.onClick(7)
    expect(a.d.toast).toHaveBeenCalledWith(7, expect.stringMatching(/inside the post box|发帖框/))
    expect(a.d.draftPost).not.toHaveBeenCalled()

    const b = setup({ read: vi.fn(async () => { throw new Error('no receiver') }) })
    await b.menu.onClick(7)
    expect(b.d.toast).toHaveBeenCalledWith(7, expect.stringMatching(/reload|刷新/i))
    expect(b.d.draftPost).not.toHaveBeenCalled()
  })

  it('empty composer: asks for notes, does not draft', async () => {
    const { d, menu } = setup({ read: vi.fn(async () => ({ notes: '', images: [], skipped: 0 }) as Read) })
    await menu.onClick(7)
    expect(d.draftPost).not.toHaveBeenCalled()
    expect(d.toast).toHaveBeenCalledWith(7, expect.stringMatching(/few notes|先写几句/))
  })

  it('drafts, then fills', async () => {
    const { d, menu } = setup()
    await menu.onClick(7)
    expect(d.draftPost).toHaveBeenCalledWith({ id: 'c1', notes: 'ship it', images: ['AAA'] })
    expect(d.toast).toHaveBeenCalledWith(7, expect.stringMatching(/Writing your post|写帖子/), 'busy')
    await menu.onDone({ type: 'draft_done', id: 'c1', ok: true, body: 'the post' })
    expect(d.fill).toHaveBeenCalledWith(7, 'the post', 'ship it')
    expect(d.toast).toHaveBeenLastCalledWith(7, expect.stringMatching(/filled this in|已填好/), 'ok')
  })

  it('mentions skipped images in the busy toast', async () => {
    const { d, menu } = setup({ read: vi.fn(async () => ({ notes: 'x', images: [], skipped: 2 }) as Read) })
    await menu.onClick(7)
    expect(d.toast).toHaveBeenCalledWith(7, expect.stringMatching(/2 image\(s\) too large|2 张图太大/), 'busy')
  })

  it('falls back to copy', async () => {
    const copied = setup({ fill: vi.fn(async () => 'copied' as const) })
    await copied.menu.onClick(7)
    await copied.menu.onDone({ type: 'draft_done', id: 'c1', ok: true, body: 'b' })
    expect(copied.d.toast).toHaveBeenLastCalledWith(7, expect.stringMatching(/copied|已复制/), 'ok')

  })

  const INTENT = 'https://x.com/intent/post?text=' + encodeURIComponent('post & more #1')

  it('fill returns false: opens X\'s own composer in a new tab with the post', async () => {
    const { d, menu } = setup({ fill: vi.fn(async () => false as const) })
    await menu.onClick(7)
    await menu.onDone({ type: 'draft_done', id: 'c1', ok: true, body: 'post & more #1' })
    expect(d.openTab).toHaveBeenCalledWith(INTENT)
    expect(d.toast).toHaveBeenLastCalledWith(7, expect.stringMatching(/new X tab|新的 X 标签页/), 'ok')
  })

  it('fill throws (tab gone): same fallback', async () => {
    const { d, menu } = setup({ fill: vi.fn(async () => { throw new Error('no receiver') }) })
    await menu.onClick(7)
    await menu.onDone({ type: 'draft_done', id: 'c1', ok: true, body: 'post & more #1' })
    expect(d.openTab).toHaveBeenCalledWith(INTENT)
  })

  it('cannot even open a tab: says so', async () => {
    const { d, menu } = setup({ fill: vi.fn(async () => false as const), openTab: vi.fn(async () => { throw new Error('nope') }) })
    await menu.onClick(7)
    await menu.onDone({ type: 'draft_done', id: 'c1', ok: true, body: 'b' })
    expect(d.toast).toHaveBeenLastCalledWith(7, expect.stringContaining('could not fill, copy or open the post'))
  })

  it('ok with an empty body fails and opens nothing', async () => {
    const { d, menu } = setup()
    await menu.onClick(7)
    await menu.onDone({ type: 'draft_done', id: 'c1', ok: true, body: '' })
    expect(d.toast).toHaveBeenLastCalledWith(7, expect.stringContaining('Could not write the post'))
    expect(d.fill).not.toHaveBeenCalled()
    expect(d.openTab).not.toHaveBeenCalled()
  })

  it('offline daemon: tries the draft and shows the failure, not "update Crier"', async () => {
    const { d, menu } = setup({
      connected: vi.fn(() => false),
      supports: vi.fn(() => false),
      draftPost: vi.fn(async () => ({ ok: false as const, error: 'offline' })),
    })
    await menu.onClick(7)
    expect(d.draftPost).toHaveBeenCalledTimes(1)
    expect(d.toast).toHaveBeenLastCalledWith(7, expect.stringContaining('offline'))
    expect(d.toast).not.toHaveBeenCalledWith(7, expect.stringMatching(/update Crier|更新 Crier/i))
  })

  it('two clicks without awaiting start one draft', async () => {
    const { d, menu } = setup()
    await Promise.all([menu.onClick(7), menu.onClick(7)])
    expect(d.draftPost).toHaveBeenCalledTimes(1)
    expect(d.toast).toHaveBeenCalledWith(7, expect.stringContaining('already writing a post here'))
  })

  it('an early return frees the tab', async () => {
    let first = true
    const { d, menu } = setup({ read: vi.fn(async () => { if (first) { first = false; return null } return { notes: 'n', images: [], skipped: 0 } as Read }) })
    await menu.onClick(7)
    await menu.onClick(7)
    expect(d.draftPost).toHaveBeenCalledTimes(1)
  })

  it('shows a refused request and a failed draft, and never fills', async () => {
    const refused = setup({ draftPost: vi.fn(async () => ({ ok: false as const, error: 'busy' })) })
    await refused.menu.onClick(3)
    expect(refused.d.toast).toHaveBeenLastCalledWith(3, expect.stringContaining('busy'))

    const { d, menu } = setup()
    await menu.onClick(5)
    await menu.onDone({ type: 'draft_done', id: 'c1', ok: false, error: 'cannot find command claude' })
    expect(d.fill).not.toHaveBeenCalled()
    expect(d.toast).toHaveBeenLastCalledWith(5, expect.stringContaining('cannot find command claude'))
  })

  it('ignores ids it did not issue', async () => {
    const { d, menu } = setup()
    await menu.onDone({ type: 'draft_done', id: 'zzz', ok: true, body: 'x' })
    expect(d.fill).not.toHaveBeenCalled()
    expect(d.toast).not.toHaveBeenCalled()
  })

  it('one draft per tab at a time', async () => {
    let n = 0
    const { d, menu } = setup({ newId: () => `c${++n}` })
    await menu.onClick(7)
    await menu.onClick(7)
    expect(d.draftPost).toHaveBeenCalledTimes(1)
    expect(d.toast).toHaveBeenLastCalledWith(7, expect.stringContaining('already writing a post here'))
    await menu.onDone({ type: 'draft_done', id: 'c1', ok: true, body: 'b' })
    await menu.onClick(7)
    expect(d.draftPost).toHaveBeenCalledTimes(2)
  })

  it('a draft that never answers frees the tab', async () => {
    let n = 0
    let fire = () => {}
    const { d, menu } = setup({ newId: () => `c${++n}`, setTimer: vi.fn((fn: () => void) => { fire = fn; return () => {} }) })
    await menu.onClick(7)
    expect(d.setTimer).toHaveBeenCalledWith(expect.any(Function), 100_000)
    fire()
    await Promise.resolve()
    expect(d.toast).toHaveBeenLastCalledWith(7, expect.stringContaining('no answer from the local AI'))
    await menu.onClick(7)
    expect(d.draftPost).toHaveBeenCalledTimes(2)
    await menu.onDone({ type: 'draft_done', id: 'c1', ok: true, body: 'late' })
    expect(d.fill).not.toHaveBeenCalled()
  })
})
