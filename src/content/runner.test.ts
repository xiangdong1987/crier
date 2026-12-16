import { describe, expect, it, vi } from 'vitest'
import type { Task } from '../core/task'
import { runOnPage } from './runner'

const task = (over: Partial<Task> = {}): Task => ({
  id: 't1', kind: 'reply', channel: 'x', body: 'hello', title: null, community: null,
  sourceUrl: 'https://x.com/a/status/1', sourceSummary: null, status: 'opened',
  expiresAt: '2030-01-01T00:00:00Z', openedAt: null, channelEnabled: true, dashboardUrl: null,
  ...over,
})

function setup(opts: { task?: Task | null; deadline?: number; html?: string } = {}) {
  let t = 0
  document.body.innerHTML = opts.html ?? ''
  const deps = {
    claim: vi.fn(async () => ({ task: opts.task === undefined ? task() : opts.task, deadline: opts.deadline ?? 600_000 })),
    markFilled: vi.fn(async (_b: string[]) => {}),
    report: vi.fn(async (_url: string) => true),
    copy: vi.fn(async (_text: string) => {}),
    toast: vi.fn((_m: string) => {}),
    doc: document,
    now: () => t,
    sleep: async (ms: number) => { t += ms },
  }
  return deps
}

describe('runOnPage', () => {
  it('is idle and touches nothing when the tab is not bound', async () => {
    const d = setup({ task: null })
    expect(await runOnPage(d)).toBe('idle')
    expect(d.copy).not.toHaveBeenCalled()
    expect(d.toast).not.toHaveBeenCalled()
    expect(d.report).not.toHaveBeenCalled()
  })

  it('copies the body when the input never appears, then times out without reporting', async () => {
    const d = setup({ deadline: 60_000 })
    expect(await runOnPage(d)).toBe('timeout')
    expect(d.copy).toHaveBeenCalledWith('hello')
    expect(d.report).not.toHaveBeenCalled()
  })

  it('copies immediately for copy-only channels', async () => {
    const d = setup({ task: task({ channel: 'v2ex', kind: 'original' }), deadline: 5000 })
    await runOnPage(d)
    expect(d.copy).toHaveBeenCalledWith('hello')
    expect(d.toast.mock.calls[0][0]).toMatch(/cop/i)
  })

  it('reports copy failure with a side-panel hint', async () => {
    const d = setup({ task: task({ channel: 'hn' }), deadline: 5000 })
    d.copy.mockRejectedValue(new Error('denied'))
    await runOnPage(d)
    expect(d.toast.mock.calls[0][0]).toMatch(/side panel/i)
    expect(d.toast.mock.calls[0][0]).toBe('Draft is on your clipboard from the side panel — paste it.')
  })

  it('page-fill channel: copy failure still points to the side panel copy button', async () => {
    const d = setup({ deadline: 30_000 })
    d.copy.mockRejectedValue(new Error('denied'))
    await runOnPage(d)
    expect(d.toast.mock.calls[0][0]).toBe('Copy failed, please copy the text from the side panel.')
  })

  it('timeout comes at the deadline', async () => {
    const d = setup({ task: task({ channel: 'hn' }), deadline: 4000 })
    expect(await runOnPage(d)).toBe('timeout')
  })
})
