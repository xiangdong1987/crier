import { describe, expect, it, vi } from 'vitest'
import { createReplyMenu, type ReplyMenuDeps, type ReplyTarget } from './replyMenu'

const TARGET: ReplyTarget = { sourceUrl: 'https://x.com/bob/status/1', author: 'bob', text: 'hello' }

function setup(over: Partial<ReplyMenuDeps> = {}) {
  const d = {
    getTarget: vi.fn(async () => TARGET as ReplyTarget | null),
    toast: vi.fn(async () => {}),
    draftReply: vi.fn(async () => ({ ok: true as const })),
    openTask: vi.fn(async () => ({ ok: true as const })),
    fillHere: vi.fn(async () => null as string[] | null),
    adoptTab: vi.fn(async () => {}),
    newId: () => 'r1',
    ...over,
  } as ReplyMenuDeps & Record<string, ReturnType<typeof vi.fn>>
  return { d, menu: createReplyMenu(d) }
}

describe('reply menu', () => {
  it('drafts the right-clicked post, says so, and opens the task when done', async () => {
    const { d, menu } = setup()
    await menu.onClick(7)
    expect(d.draftReply).toHaveBeenCalledWith({ id: 'r1', ...TARGET })
    expect(d.toast).toHaveBeenCalledWith(7, expect.stringMatching(/drafting|生成/i), 'busy')
    await menu.onDone({ type: 'draft_done', id: 'r1', ok: true, taskId: 't9' })
    expect(d.openTask).toHaveBeenCalledWith('t9')
    // The spinner in the right-clicked tab is replaced, not left running.
    expect(d.toast).toHaveBeenLastCalledWith(7, expect.stringMatching(/new tab|新标签/i), 'ok')
  })

  it('does not ask the daemon when no post was right-clicked', async () => {
    const { d, menu } = setup({ getTarget: vi.fn(async () => null) })
    await menu.onClick(7)
    expect(d.draftReply).not.toHaveBeenCalled()
    expect(d.toast).toHaveBeenCalledWith(7, expect.stringMatching(/right-click|右键/i))
  })

  it('asks to reload the page when its content script cannot be reached', async () => {
    const { d, menu } = setup({ getTarget: vi.fn(async () => { throw new Error('no receiver') }) })
    await menu.onClick(7)
    expect(d.draftReply).not.toHaveBeenCalled()
    expect(d.toast).toHaveBeenCalledWith(7, expect.stringMatching(/reload|刷新/i))
  })

  it('shows a refused request and a failed draft in the tab that asked', async () => {
    const refused = setup({ draftReply: vi.fn(async () => ({ ok: false as const, error: 'offline' })) })
    await refused.menu.onClick(3)
    expect(refused.d.toast).toHaveBeenCalledWith(3, expect.stringContaining('offline'))

    const { d, menu } = setup()
    await menu.onClick(5)
    await menu.onDone({ type: 'draft_done', id: 'r1', ok: false, error: 'cannot find command claude' })
    expect(d.openTask).not.toHaveBeenCalled()
    expect(d.toast).toHaveBeenLastCalledWith(5, expect.stringContaining('cannot find command claude'))
  })

  it('opens a finished draft even when it was asked before a worker restart', async () => {
    const { d, menu } = setup()
    await menu.onDone({ type: 'draft_done', id: 'old', ok: true, taskId: 't1' })
    expect(d.openTask).toHaveBeenCalledWith('t1')
    expect(d.toast).not.toHaveBeenCalled()
  })

  it("fills the reply right there when the right-click was on the post's own page", async () => {
    const { d, menu } = setup({ fillHere: vi.fn(async () => ['https://x.com/bob/status/1']) })
    await menu.onClick(7)
    await menu.onDone({ type: 'draft_done', id: 'r1', ok: true, taskId: 't9', body: 'Nice one' })
    expect(d.fillHere).toHaveBeenCalledWith(7, TARGET.sourceUrl, 'Nice one')
    expect(d.adoptTab).toHaveBeenCalledWith(7, 't9', TARGET.sourceUrl, ['https://x.com/bob/status/1'])
    expect(d.openTask).not.toHaveBeenCalled()
    expect(d.toast).toHaveBeenLastCalledWith(7, expect.stringMatching(/send|发送/i), 'ok')
  })

  it('opens a new tab when the page cannot take the reply', async () => {
    const { d, menu } = setup({ fillHere: vi.fn(async () => { throw new Error('tab closed') }) })
    await menu.onClick(7)
    await menu.onDone({ type: 'draft_done', id: 'r1', ok: true, taskId: 't9', body: 'Nice one' })
    expect(d.openTask).toHaveBeenCalledWith('t9')
    expect(d.adoptTab).not.toHaveBeenCalled()
  })

  it('replyMenu ignores ids it did not issue', async () => {
    const { d, menu } = setup()
    await menu.onDone({ type: 'draft_done', id: 'other', ok: true, body: 'x' })
    expect(d.openTask).not.toHaveBeenCalled()
    expect(d.toast).not.toHaveBeenCalled()
  })
})
