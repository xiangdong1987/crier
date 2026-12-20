import { describe, expect, it, vi } from 'vitest'
import { adapterFor } from '../platforms'
import { RejectedError, type TaskSource } from '../core/source'
import type { StoredTask } from '@crier/protocol'
import { mkTask } from '../core/testing'
import { createBindings } from './bindings'
import { createMessageHandler, type Msg, type Sender } from './messages'
import { memoryArea } from './testing'

const task = (id: string, channel = 'x'): StoredTask => mkTask({ id, channel: channel as StoredTask['channel'] })

const EXT_ORIGIN = 'chrome-extension://abcdefgh/'
const opened = (id: string): StoredTask => ({ ...task(id), status: 'opened' })

function setup(source: Partial<TaskSource> = {}, tasks: StoredTask[] = [opened('t1')]) {
  const bindings = createBindings(memoryArea())
  const src = {
    markOpened: vi.fn(async () => {}), reportLink: vi.fn(async () => {}), markDone: vi.fn(async () => {}),
    reject: vi.fn(async () => {}), editText: vi.fn(async () => {}), ...source,
  } as unknown as TaskSource
  const refresh = vi.fn(async () => {})
  const refill = vi.fn(async (_tabId: number, _from: string, _to: string) => true)
  const openTab = vi.fn(async () => 42 as number | undefined)
  const conn = {
    state: vi.fn(() => 'connected' as const),
    supports: vi.fn((_f: string) => true),
    connect: vi.fn(async () => {}),
    pair: vi.fn(async () => ({ ok: true })),
    unpair: vi.fn(async () => {}),
    lastError: vi.fn(() => null as 'version_mismatch' | null),
    fetchImage: vi.fn(async (_id: string, _i: number) => ({ ok: true as const, mime: 'image/png', chunks: ['AA=='] })),
  }
  const compose = {
    draft: vi.fn(async (_r: { notes: string; images: string[] }) => ({ ok: true as const, body: 'drafted' })),
    open: vi.fn(async (_r: { text: string; images: { name: string; type: string; data: string }[] }) => ({ ok: true as const, result: 'filled' as const })),
  }
  const analyze = { fromLink: vi.fn(async (_url: string) => ({ ok: true as const, note: 'analyses/x.md' })) }
  let now = 1000
  const handle = createMessageHandler({
    source: src, conn, refill,
    getSnapshot: async () => ({ tasks }),
    refresh, bindings, openTab, now: () => now, extensionOrigin: EXT_ORIGIN, compose, analyze,
  })
  const asPanel = (m: Msg, sender: Sender = { url: `${EXT_ORIGIN}sidepanel.html` }) => handle(m, sender)
  return { handle: asPanel, raw: handle, compose, analyze, refill, src, refresh, openTab, bindings, conn, setNow: (n: number) => { now = n } }
}

describe('task:open', () => {
  it('openTask is also callable directly by the background (right-click replies)', async () => {
    const s = setup({}, [task('t1')])
    expect(await s.raw.openTask('t1')).toEqual({ ok: true })
    expect(s.openTab).toHaveBeenCalledTimes(1)
    expect(await s.raw.openTask('nope')).toEqual({ ok: false, error: 'Task not found' })
  })

  it('marks opened, opens the adapter target and binds the tab', async () => {
    const s = setup({}, [task('t1')])
    const r = await s.handle({ type: 'task:open', taskId: 't1' })
    expect(r).toEqual({ ok: true })
    expect(s.src.markOpened).toHaveBeenCalledWith('t1')
    expect(s.openTab).toHaveBeenCalledTimes(1)
    expect((s.openTab.mock.calls as unknown[][])[0][0]).toBe(adapterFor('x').buildTarget(task('t1')))
    expect((await s.bindings.claimTab(42, 1001))?.taskId).toBe('t1')
  })
  it('does not open a tab when markOpened is rejected', async () => {
    const s = setup({ markOpened: vi.fn(async () => { throw new RejectedError('expired') }) }, [task('t1')])
    const r = await s.handle({ type: 'task:open', taskId: 't1' })
    expect(r).toEqual({ ok: false, error: 'expired' })
    expect(s.openTab).not.toHaveBeenCalled()
  })
  it('a task with no page to open fails before markOpened', async () => {
    const s = setup({}, [{ ...task('t1', 'other'), kind: 'reply' }])
    const r = (await s.handle({ type: 'task:open', taskId: 't1' })) as { ok: boolean }
    expect(r.ok).toBe(false)
    expect(s.src.markOpened).not.toHaveBeenCalled()
    expect(s.openTab).not.toHaveBeenCalled()
  })
  it('an already opened task is reopened without markOpened', async () => {
    const s = setup()
    await s.handle({ type: 'task:open', taskId: 't1' })
    expect(s.src.markOpened).not.toHaveBeenCalled()
    expect(s.openTab).toHaveBeenCalled()
  })
  it('the task status decides, not what the panel thought: a pending task is marked opened', async () => {
    const s = setup({}, [task('t1')])
    await s.handle({ type: 'task:open', taskId: 't1', reopen: true } as never)
    expect(s.src.markOpened).toHaveBeenCalledWith('t1')
  })
})

const onX = (id: number, url = 'https://x.com/home') => ({ tab: { id }, url })

describe('tab:image', () => {
  const onXhs = (tabId: number) => ({ tab: { id: tabId }, url: 'https://creator.xiaohongshu.com/publish/publish?from=menu&target=image' })
  const xhs = (n: number): StoredTask => ({ ...task('t1', 'xiaohongshu'), status: 'opened', title: 't', imageCount: n })
  it('fetches an image of the bound task from the daemon', async () => {
    const s = setup({}, [xhs(2)])
    await s.bindings.bindTab(42, 't1', 1000)
    expect(await s.raw({ type: 'tab:image', index: 1 }, onXhs(42))).toEqual({ ok: true, mime: 'image/png', chunks: ['AA=='] })
    expect(s.conn.fetchImage).toHaveBeenCalledWith('t1', 1)
  })
  it('refuses unbound tabs and indexes past the image count without asking the daemon', async () => {
    const s = setup({}, [xhs(1)])
    expect(await s.raw({ type: 'tab:image', index: 0 }, onXhs(7))).toEqual({ ok: false, error: 'No task for this tab' })
    await s.bindings.bindTab(42, 't1', 1000)
    expect(await s.raw({ type: 'tab:image', index: 1 }, onXhs(42))).toEqual({ ok: false, error: 'No such image' })
    expect(s.conn.fetchImage).not.toHaveBeenCalled()
  })
})

describe('tab:claim', () => {
  it('returns null for unbound tabs', async () => {
    const s = setup()
    expect(await s.handle({ type: 'tab:claim' }, onX(5))).toEqual({ task: null })
  })
  it('returns null when the sender page is not on the task platform', async () => {
    const s = setup()
    await s.bindings.bindTab(42, 't1', 1000)
    expect(await s.handle({ type: 'tab:claim' }, onX(42, 'https://www.reddit.com/'))).toEqual({ task: null })
    expect(await s.handle({ type: 'tab:claim' }, { tab: { id: 42 } })).toEqual({ task: null })
  })
  it('after tab:filled, later claims return the stored fill state', async () => {
    const s = setup()
    await s.bindings.bindTab(42, 't1', 1000)
    const first = (await s.handle({ type: 'tab:claim' }, onX(42))) as Record<string, unknown>
    expect(first.filled).toBe(false)
    await s.handle({ type: 'tab:filled', baseline: ['https://x.com/me/status/1'] }, onX(42, 'https://x.com/intent/post'))
    const again = (await s.handle({ type: 'tab:claim' }, onX(42))) as Record<string, unknown>
    expect(again).toMatchObject({ filled: true, baseline: ['https://x.com/me/status/1'] })
  })
  it('tab:filled from a page off the task platform is ignored', async () => {
    const s = setup()
    await s.bindings.bindTab(42, 't1', 1000)
    await s.handle({ type: 'tab:filled', baseline: [] }, onX(42, 'https://evil.example.com/'))
    expect((await s.bindings.claimTab(42, 1001))?.filled).toBeUndefined()
  })
  it('returns the task for a bound tab, null once expired or task gone', async () => {
    const s = setup()
    await s.handle({ type: 'task:open', taskId: 't1' })
    const r = (await s.handle({ type: 'tab:claim' }, onX(42))) as { task: StoredTask; deadline: number }
    expect(r.task.id).toBe('t1')
    expect(r.deadline).toBe(1000 + 600000)
    s.setNow(1000 + 600001)
    expect(await s.handle({ type: 'tab:claim' }, onX(42))).toEqual({ task: null })
    const gone = setup({}, [])
    await gone.bindings.bindTab(9, 'zzz', 1000)
    expect(await gone.handle({ type: 'tab:claim' }, onX(9))).toEqual({ task: null })
  })
})

describe('bound task lifecycle', () => {
  it.each(['cancelled', 'expired', 'skipped', 'posted', 'pending'] as const)(
    'tab:claim returns null and unbinds when the task is %s',
    async (status) => {
      const s = setup({}, [{ ...task('t1'), status }])
      await s.bindings.bindTab(42, 't1', 1000)
      expect(await s.handle({ type: 'tab:claim' }, onX(42))).toEqual({ task: null })
      expect(await s.bindings.claimTab(42, 1001)).toBeNull()
    },
  )
  it('unbinds when the task vanished from the snapshot', async () => {
    const s = setup({}, [])
    await s.bindings.bindTab(42, 'gone', 1000)
    expect(await s.handle({ type: 'tab:claim' }, onX(42))).toEqual({ task: null })
    expect(await s.bindings.claimTab(42, 1001)).toBeNull()
  })
  it('tab:published for a cancelled task does not report a link', async () => {
    const s = setup({}, [{ ...task('t1'), status: 'cancelled' }])
    await s.bindings.bindTab(42, 't1', 1000)
    expect(await s.handle({ type: 'tab:published', url: 'https://x.com/a/status/1' }, onX(42))).toEqual({ ok: false })
    expect(s.src.reportLink).not.toHaveBeenCalled()
  })
})

describe('task:link', () => {
  it('reports an http(s) link for an opened task', async () => {
    const s = setup()
    expect(await s.handle({ type: 'task:link', taskId: 't1', url: 'https://x.com/a/status/1' })).toEqual({ ok: true })
    expect(s.src.reportLink).toHaveBeenCalledWith('t1', 'https://x.com/a/status/1')
  })
  it.each(['javascript:alert(1)', 'ftp://x.com/a', 'not a url', ''])('rejects %j', async (url) => {
    const s = setup()
    const r = (await s.handle({ type: 'task:link', taskId: 't1', url })) as { ok: boolean }
    expect(r.ok).toBe(false)
    expect(s.src.reportLink).not.toHaveBeenCalled()
  })
  it('rejects a link for a task that is not opened', async () => {
    const s = setup({}, [task('t1')])
    const r = (await s.handle({ type: 'task:link', taskId: 't1', url: 'https://x.com/a' })) as { ok: boolean }
    expect(r.ok).toBe(false)
    expect(s.src.reportLink).not.toHaveBeenCalled()
  })
})

describe('task:edit syncs the open page', () => {
  it('replaces the old draft in tabs bound to an opened task', async () => {
    const s = setup({}, [{ ...opened('t1'), body: 'old text' }])
    await s.bindings.bindTab(7, 't1', 1000)
    expect(await s.handle({ type: 'task:edit', taskId: 't1', body: 'new text' })).toEqual({ ok: true })
    expect(s.refill).toHaveBeenCalledWith(7, 'old text', 'new text')
  })
  it('leaves pages alone for pending tasks, unchanged text, or failed edits', async () => {
    const s = setup({ editText: vi.fn(async () => { throw new RejectedError('nope') }) }, [task('p'), { ...opened('o'), body: 'same' }, { ...opened('f'), body: 'x' }])
    await s.bindings.bindTab(1, 'p', 1000)
    await s.bindings.bindTab(2, 'o', 1000)
    await s.bindings.bindTab(3, 'f', 1000)
    await s.handle({ type: 'task:edit', taskId: 'p', body: 'new' })
    await s.handle({ type: 'task:edit', taskId: 'o', body: 'same' })
    await s.handle({ type: 'task:edit', taskId: 'f', body: 'y' })
    expect(s.refill).not.toHaveBeenCalled()
  })
  it('a tab that cannot be reached does not fail the save', async () => {
    const s = setup({}, [{ ...opened('t1'), body: 'old' }])
    s.refill.mockRejectedValue(new Error('no content script'))
    await s.bindings.bindTab(7, 't1', 1000)
    expect(await s.handle({ type: 'task:edit', taskId: 't1', body: 'new' })).toEqual({ ok: true })
  })
})

describe('task:done', () => {
  it('marks an opened task done without a link', async () => {
    const s = setup()
    expect(await s.handle({ type: 'task:done', taskId: 't1' })).toEqual({ ok: true })
    expect(s.src.markDone).toHaveBeenCalledWith('t1')
  })
  it('rejects a task that is not opened', async () => {
    const s = setup({}, [task('t1')])
    const r = (await s.handle({ type: 'task:done', taskId: 't1' })) as { ok: boolean }
    expect(r.ok).toBe(false)
    expect(s.src.markDone).not.toHaveBeenCalled()
  })
  it('asks for an update when the daemon cannot mark done', async () => {
    const s = setup()
    s.conn.supports.mockReturnValue(false)
    expect(await s.handle({ type: 'task:done', taskId: 't1' })).toEqual({ ok: false, error: 'update' })
    expect(s.src.markDone).not.toHaveBeenCalled()
  })
})

describe('task:reject', () => {
  it('skips pending and opened tasks with an optional reason', async () => {
    const s = setup({}, [task('p'), opened('o')])
    expect(await s.handle({ type: 'task:reject', taskId: 'p', reason: 'dup' })).toEqual({ ok: true })
    expect(await s.handle({ type: 'task:reject', taskId: 'o' })).toEqual({ ok: true })
    expect(s.src.reject).toHaveBeenNthCalledWith(1, 'p', 'dup')
    expect(s.src.reject).toHaveBeenNthCalledWith(2, 'o', undefined)
  })
})

describe('extension-pages-only messages', () => {
  const fromTab = { tab: { id: 7 }, url: 'https://x.com/home' }
  const fromOptions = { tab: { id: 3 }, url: `${EXT_ORIGIN}options.html` }
  it.each([
    { type: 'conn:pair', code: '123456' },
    { type: 'conn:unpair' },
    { type: 'tasks:get' },
    { type: 'tasks:refresh' },
    { type: 'task:open', taskId: 't1' },
    { type: 'task:reject', taskId: 't1' },
    { type: 'task:edit', taskId: 't1', body: 'b' },
    { type: 'task:link', taskId: 't1', url: 'https://x.com/a' },
  ] as const)('rejects $type from a tab', async (msg) => {
    const s = setup()
    const r = (await s.handle(msg, fromTab)) as { ok: boolean }
    expect(r.ok).toBe(false)
    expect(s.conn.pair).not.toHaveBeenCalled()
    expect(s.conn.unpair).not.toHaveBeenCalled()
    expect(s.src.markOpened).not.toHaveBeenCalled()
    expect(s.src.reject).not.toHaveBeenCalled()
    expect(s.src.editText).not.toHaveBeenCalled()
    expect(s.src.reportLink).not.toHaveBeenCalled()
    expect(s.refresh).not.toHaveBeenCalled()
    expect(r).not.toHaveProperty('tasks')
  })
  it('tasks:get reports the connection error', async () => {
    const s = setup()
    s.conn.state.mockReturnValue('offline' as never)
    s.conn.lastError.mockReturnValue('version_mismatch')
    expect(await s.handle({ type: 'tasks:get' })).toMatchObject({ state: 'offline', lastError: 'version_mismatch' })
  })
})

describe('extension origin check', () => {
  it('accepts pairing from the options page (it has a tab) and from the side panel (no tab)', async () => {
    const s = setup()
    expect(await s.handle({ type: 'conn:pair', code: '123456' }, { tab: { id: 3 }, url: `${EXT_ORIGIN}options.html` })).toEqual({ ok: true })
    expect(await s.handle({ type: 'conn:unpair' }, { url: `${EXT_ORIGIN}sidepanel.html` })).toEqual({ ok: true })
    expect(s.conn.pair).toHaveBeenCalled()
  })
  it('rejects a content script and a sender without url', async () => {
    const s = setup()
    expect((await s.handle({ type: 'conn:pair', code: '1' }, { tab: { id: 3 }, url: 'https://x.com/home' }) as { ok: boolean }).ok).toBe(false)
    expect((await s.raw({ type: 'conn:unpair' }) as { ok: boolean }).ok).toBe(false)
    expect(s.conn.pair).not.toHaveBeenCalled()
  })
})

describe('task:open race', () => {
  it('waits for the refreshed snapshot before opening the tab, so an early claim keeps the binding', async () => {
    let list: StoredTask[] = [task('t1')]
    const s = setup({}, list)
    // replace snapshot with an async-applied one
    const bindings = createBindings(memoryArea())
    const refresh = vi.fn(async () => { await new Promise((r) => setTimeout(r, 5)); list = [opened('t1')] })
    const openTab = vi.fn(async () => { await bindings.bindTab(42, 't1', 1000); return 42 as number | undefined })
    const handle = createMessageHandler({
      source: s.src, conn: s.conn, getSnapshot: async () => ({ tasks: list }), refresh,
      bindings: { ...bindings, bindTab: async () => {} } as typeof bindings, openTab, now: () => 1000, extensionOrigin: EXT_ORIGIN, compose: s.compose, analyze: s.analyze, refill: s.refill,
    })
    // wrap openTab to claim immediately once it is called
    let claimed: unknown
    openTab.mockImplementation(async () => {
      await bindings.bindTab(42, 't1', 1000)
      claimed = await handle({ type: 'tab:claim' }, onX(42))
      return 42
    })
    await handle({ type: 'task:open', taskId: 't1' }, { url: `${EXT_ORIGIN}sidepanel.html` })
    expect((claimed as { task: { id: string } }).task.id).toBe('t1')
    expect(await bindings.claimTab(42, 1001)).not.toBeNull()
  })
})

describe('tab:published', () => {
  it('reports link, unbinds and refreshes', async () => {
    const s = setup()
    await s.bindings.bindTab(42, 't1', 1000)
    await s.handle({ type: 'tab:published', url: 'https://x.com/a/status/1' }, onX(42))
    expect(s.src.reportLink).toHaveBeenCalledWith('t1', 'https://x.com/a/status/1')
    expect(await s.bindings.claimTab(42, 1001)).toBeNull()
    expect(s.refresh).toHaveBeenCalled()
  })
  it('gives up silently when rejected', async () => {
    const s = setup({ reportLink: vi.fn(async () => { throw new RejectedError('has link') }) })
    await s.bindings.bindTab(42, 't1', 1000)
    await expect(s.handle({ type: 'tab:published', url: 'u' }, onX(42))).resolves.toEqual({ ok: false })
    expect(s.src.reportLink).toHaveBeenCalledTimes(1)
    expect(await s.bindings.claimTab(42, 1001)).toBeNull()
  })
  it('ignores tabs without a binding', async () => {
    const s = setup()
    await s.handle({ type: 'tab:published', url: 'u' }, onX(1))
    expect(s.src.reportLink).not.toHaveBeenCalled()
  })
  it('ignores reports from a page off the task platform', async () => {
    const s = setup()
    await s.bindings.bindTab(42, 't1', 1000)
    expect(await s.handle({ type: 'tab:published', url: 'u' }, onX(42, 'https://example.com/'))).toEqual({ ok: false })
    expect(s.src.reportLink).not.toHaveBeenCalled()
  })
})

describe('misc', () => {
  it('tasks:get returns the snapshot and the connection state', async () => {
    const s = setup()
    expect(await s.handle({ type: 'tasks:get' })).toEqual({ state: 'connected', lastError: null, tasks: [opened('t1')] })
  })
  it('conn:state reports the state and kicks a connect', async () => {
    const s = setup()
    expect(await s.handle({ type: 'conn:state' })).toEqual({ state: 'connected' })
    expect(s.conn.connect).toHaveBeenCalled()
  })
  it('conn:pair and conn:unpair go to the connection', async () => {
    const s = setup()
    expect(await s.handle({ type: 'conn:pair', code: '123456' })).toEqual({ ok: true })
    expect(s.conn.pair).toHaveBeenCalledWith('123456')
    expect(await s.handle({ type: 'conn:unpair' })).toEqual({ ok: true })
    expect(s.conn.unpair).toHaveBeenCalled()
  })
  it('task:reject / task:edit / task:link report daemon errors', async () => {
    const s = setup({ reject: vi.fn(async () => { throw new RejectedError('cannot skip task in status posted') }) })
    expect(await s.handle({ type: 'task:reject', taskId: 't1' })).toEqual({ ok: false, error: 'cannot skip task in status posted' })
    expect(await s.handle({ type: 'task:edit', taskId: 't1', body: 'b' })).toEqual({ ok: true })
    expect(s.src.editText).toHaveBeenCalledWith('t1', 'b', undefined)
    expect(await s.handle({ type: 'task:edit', taskId: 't1', body: 'b', points: 'shorter' })).toEqual({ ok: true })
    expect(s.src.editText).toHaveBeenLastCalledWith('t1', 'b', undefined, 'shorter')
  })
})

describe('analyze:link', () => {
  it('the side panel reaches the analyzer; a page cannot', async () => {
    const s = setup()
    expect(await s.handle({ type: 'analyze:link', url: 'https://x.com/a/status/1' })).toEqual({ ok: true, note: 'analyses/x.md' })
    expect(s.analyze.fromLink).toHaveBeenCalledWith('https://x.com/a/status/1')
    expect(await s.raw({ type: 'analyze:link', url: 'https://x.com/a/status/1' }, { url: 'https://x.com/home', tab: { id: 1 } }))
      .toEqual({ ok: false, error: 'Not allowed from a page' })
    expect(s.analyze.fromLink).toHaveBeenCalledTimes(1)
  })
})

describe('compose:draft / compose:open', () => {
  it('the side panel reaches the compose module', async () => {
    const s = setup()
    expect(await s.handle({ type: 'compose:draft', notes: 'n', images: ['A'] })).toEqual({ ok: true, body: 'drafted' })
    expect(s.compose.draft).toHaveBeenCalledWith({ notes: 'n', images: ['A'] })
    expect(await s.handle({ type: 'compose:open', text: 't', images: [] })).toEqual({ ok: true, result: 'filled' })
    expect(s.compose.open).toHaveBeenCalledWith({ text: 't', images: [] })
  })

  it('both are refused from a content script and from a sender without url', async () => {
    const s = setup()
    for (const sender of [{ url: 'https://x.com/home', tab: { id: 1 } }, {}]) {
      expect(await s.raw({ type: 'compose:draft', notes: 'n', images: [] }, sender)).toEqual({ ok: false, error: 'Not allowed from a page' })
      expect(await s.raw({ type: 'compose:open', text: 't', images: [] }, sender)).toEqual({ ok: false, error: 'Not allowed from a page' })
    }
    expect(s.compose.draft).not.toHaveBeenCalled()
    expect(s.compose.open).not.toHaveBeenCalled()
  })
})
