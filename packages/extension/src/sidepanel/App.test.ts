import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { StoredTask } from '@crier/protocol'
import { mkTask } from '../core/testing'

const send = vi.fn()
const watchers = new Set<() => void>()
vi.mock('../core/imageEncode', () => ({ encodeForAi: vi.fn(async () => 'QQ==') }))
vi.mock('./api', () => ({
  send: (m: unknown) => send(m),
  openSettings: vi.fn(),
  watchSnapshot: (cb: () => void) => {
    watchers.add(cb)
    return () => watchers.delete(cb)
  },
}))

import App from './App.vue'

const now = Date.now()
const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString()

const task = (over: Partial<StoredTask> = {}): StoredTask => mkTask({
  id: 't1', kind: 'reply', channel: 'x', body: 'draft body', agent: 'Claude Code',
  sourceUrl: 'https://x.com/a/status/1', sourceSummary: 'original post', status: 'pending',
  expiresAt: iso(31 * 3600_000 + 60_000), updatedAt: iso(0), ...over,
})

function reply(tasks: StoredTask[], extra: Record<string, unknown> = {}) {
  send.mockImplementation(async (m: { type: string }) =>
    m.type === 'tasks:get' ? { tasks, state: 'connected', ...extra } : { ok: true })
}

async function mountApp() {
  const w = mount(App)
  await flushPromises()
  return w
}

const setLang = (l: string) => Object.defineProperty(navigator, 'language', { value: l, configurable: true })
const clipboard = () => navigator.clipboard.writeText as ReturnType<typeof vi.fn>

enableAutoUnmount(afterEach)

beforeEach(() => {
  send.mockReset()
  setLang('en-US')
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true })
})

describe('side panel', () => {
  it('shows the stored list, then asks the background to refresh and reloads', async () => {
    reply([task()])
    await mountApp()
    expect(send.mock.calls.map((c) => c[0].type)).toEqual(['tasks:get', 'tasks:refresh', 'tasks:get'])
  })

  it('reloads when the stored snapshot changes, and stops listening on unmount', async () => {
    reply([task()])
    const w = await mountApp()
    expect(watchers.size).toBe(1)
    reply([task({ id: 'a' }), task({ id: 'b' })])
    for (const cb of watchers) cb()
    await flushPromises()
    expect(w.findAll('[data-testid=pending] [data-testid=card]')).toHaveLength(2)
    w.unmount()
    expect(watchers.size).toBe(0)
  })

  it('header shows the connection dot and "Pending N · Posted today M"', async () => {
    reply([
      task({ id: 'a' }), task({ id: 'b' }),
      task({ id: 'p', status: 'posted', postedAt: iso(0), postedUrl: 'https://x.com/me/status/9' }),
    ])
    const w = await mountApp()
    expect(w.get('[data-testid=dot]').classes()).toContain('dot-connected')
    expect(w.get('[data-testid=stats]').text()).toBe('Pending 2 · Posted today 1')
  })

  it('renders pending, in-progress and recent sections by status; recent is collapsed by default', async () => {
    reply([
      task({ id: 'a' }),
      task({ id: 'c', status: 'opened', updatedAt: iso(-12 * 60_000) }),
      task({ id: 'p', status: 'posted', postedAt: iso(0), postedUrl: 'https://x.com/me/status/9', body: 'posted text' }),
      task({ id: 's', status: 'skipped', body: 'skipped text' }),
    ])
    const w = await mountApp()
    expect(w.findAll('[data-testid=pending] [data-testid=card]')).toHaveLength(1)
    expect(w.findAll('[data-testid=awaiting] [data-testid=card]')).toHaveLength(1)
    expect(w.get('[data-testid=awaiting]').text()).toContain('Opened 12 min ago')
    expect(w.findAll('[data-testid=recent-item]')).toHaveLength(0)
    expect(w.get('[data-testid=recent-toggle]').text()).toContain('2')
    await w.get('[data-testid=recent-toggle]').trigger('click')
    const items = w.findAll('[data-testid=recent-item]')
    expect(items).toHaveLength(2)
    expect(items[0].get('a').attributes('href')).toBe('https://x.com/me/status/9')
    expect(items[1].find('a').exists()).toBe(false)
  })

  it('cards show the source AI, remaining time, reason, Reddit community, title and reply summary', async () => {
    reply([
      task({ id: 'r', reason: 'Thread asks for a tool like ours' }),
      task({
        id: 'o', kind: 'original', channel: 'reddit', title: 'Show r/webdev: a side panel', community: 'webdev',
        sourceUrl: null, sourceSummary: null, agent: 'Codex', expiresAt: iso(7 * 24 * 3600_000),
      }),
    ])
    const w = await mountApp()
    const [x, reddit] = w.findAll('[data-testid=card]')
    expect(x.text()).toContain('X · Reply')
    expect(x.text()).toContain('From Claude Code')
    expect(x.text()).toContain('31 h left')
    expect(x.text()).toContain('original post')
    expect(x.get('[data-testid=reason]').text()).toBe("AI's reasoning: Thread asks for a tool like ours")
    expect(reddit.text()).toContain('Reddit · Original')
    expect(reddit.text()).toContain('r/webdev')
    expect(reddit.get('[data-testid=title]').text()).toBe('Show r/webdev: a side panel')
    expect(reddit.text()).toContain('From Codex')
    expect(reddit.find('[data-testid=reason]').exists()).toBe(false)
  })

  it('the body is clamped to three lines until clicked', async () => {
    reply([task()])
    const w = await mountApp()
    const body = w.get('[data-testid=body]')
    expect(body.classes()).toContain('clamped')
    await body.trigger('click')
    expect(body.classes()).not.toContain('clamped')
  })

  it('says the daemon is not running when offline, still listing the last tasks', async () => {
    reply([task()], { state: 'offline' })
    const w = await mountApp()
    expect(w.get('[data-testid=dot]').classes()).toContain('dot-offline')
    expect(w.get('[data-testid=offline]').text()).toContain('crier-mcp')
    expect(w.findAll('[data-testid=pending] [data-testid=card]')).toHaveLength(1)
  })

  it('explains a crier-mcp version mismatch instead of "not running"', async () => {
    reply([task()], { state: 'offline', lastError: 'version_mismatch' })
    const w = await mountApp()
    expect(w.get('[data-testid=offline]').text()).toContain('version mismatch')
  })

  it('not paired: shows the one setup command; manual configs are under Manual setup', async () => {
    reply([], { state: 'unpaired' })
    const w = await mountApp()
    expect(w.find('[data-testid=setup]').exists()).toBe(true)
    expect(w.find('[data-testid=pending]').exists()).toBe(false)
    await w.get('[data-testid=copy-setup]').trigger('click')
    expect(clipboard()).toHaveBeenLastCalledWith('npx -y crier-mcp setup')
    expect(w.text()).toContain('Node 20')
    expect(w.get('[data-testid=advanced]').element.hasAttribute('open')).toBe(false)
    await w.get('[data-testid=copy-pair]').trigger('click')
    expect(clipboard()).toHaveBeenLastCalledWith('npx -y crier-mcp pair')
    await w.get('[data-testid=copy-config]').trigger('click')
    expect(clipboard()).toHaveBeenLastCalledWith('claude mcp add crier -s user -- npx -y crier-mcp')
    await w.get('[data-testid=tab-codex]').trigger('click')
    await w.get('[data-testid=copy-config]').trigger('click')
    expect(clipboard()).toHaveBeenLastCalledWith('[mcp_servers.crier]\ncommand = "npx"\nargs = ["-y", "crier-mcp"]')
    await w.get('[data-testid=tab-cursor]').trigger('click')
    await w.get('[data-testid=copy-config]').trigger('click')
    expect(JSON.parse(clipboard().mock.lastCall![0])).toEqual({ mcpServers: { crier: { command: 'npx', args: ['-y', 'crier-mcp'] } } })
    expect(w.text()).not.toContain('/path/to/crier')
  })

  it('pairs from the side panel with a 6-digit code', async () => {
    reply([], { state: 'unpaired' })
    const w = await mountApp()
    expect(w.get('[data-testid=pair]').attributes('disabled')).toBeDefined()
    await w.get('[data-testid=code]').setValue(' 123456 ')
    await w.get('[data-testid=pair-form]').trigger('submit')
    await flushPromises()
    expect(send).toHaveBeenCalledWith({ type: 'conn:pair', code: '123456' })
  })

  it('a rejected pairing shows a red dot and asks to pair again', async () => {
    reply([], { state: 'bad_key' })
    const w = await mountApp()
    expect(w.get('[data-testid=dot]').classes()).toContain('dot-bad')
    expect(w.get('[data-testid=bad-key]').text()).toContain('no longer valid')
    expect(w.find('[data-testid=code]').exists()).toBe(true)
  })

  it('edit sends task:edit; title input only for original posts', async () => {
    reply([task({ id: 'r' }), task({ id: 'o', kind: 'original', title: 'T', channel: 'reddit', community: 'x' })])
    const w = await mountApp()
    const cards = w.findAll('[data-testid=card]')
    await cards[0].get('[data-testid=edit]').trigger('click')
    expect(cards[0].find('[data-testid=title-input]').exists()).toBe(false)
    await cards[1].get('[data-testid=edit]').trigger('click')
    expect(cards[1].find('[data-testid=title-input]').exists()).toBe(true)
    await cards[1].get('[data-testid=title-input]').setValue('New T')
    await cards[1].get('[data-testid=body-input]').setValue('New body')
    await cards[1].get('[data-testid=save]').trigger('click')
    expect(send).toHaveBeenCalledWith({ type: 'task:edit', taskId: 'o', body: 'New body', title: 'New T' })
  })

  it('Go copies the body synchronously then sends task:open', async () => {
    reply([task()])
    const w = await mountApp()
    await w.get('[data-testid=go]').trigger('click')
    expect(clipboard()).toHaveBeenCalledWith('draft body')
    expect(send).toHaveBeenCalledWith({ type: 'task:open', taskId: 't1' })
  })

  it('Open again sends task:open and still works if the clipboard fails', async () => {
    clipboard().mockRejectedValue(new Error('denied'))
    reply([task({ status: 'opened' })])
    const w = await mountApp()
    await w.get('[data-testid=reopen]').trigger('click')
    await flushPromises()
    expect(clipboard()).toHaveBeenCalledWith('draft body')
    expect(send).toHaveBeenCalledWith({ type: 'task:open', taskId: 't1' })
  })

  it('an opened task can be edited too', async () => {
    reply([task({ status: 'opened' })])
    const w = await mountApp()
    await w.get('[data-testid=edit]').trigger('click')
    await w.get('[data-testid=body-input]').setValue('Better reply')
    await w.get('[data-testid=save]').trigger('click')
    expect(send).toHaveBeenCalledWith({ type: 'task:edit', taskId: 't1', body: 'Better reply' })
  })

  it('AI polish rewrites the draft with the points, and only Save stores it', async () => {
    reply([task()])
    send.mockImplementation(async (m: { type: string }) =>
      m.type === 'tasks:get' ? { tasks: [task()], state: 'connected' }
        : m.type === 'compose:draft' ? { ok: true, body: 'Polished reply' } : { ok: true })
    const w = await mountApp()
    await w.get('[data-testid=edit]').trigger('click')
    expect(w.get('[data-testid=polish]').attributes('disabled')).toBeDefined()
    await w.get('[data-testid=points-input]').setValue('shorter, mention MIT')
    await w.get('[data-testid=polish]').trigger('click')
    await flushPromises()
    const draft = send.mock.calls.map((c) => c[0]).find((m) => m.type === 'compose:draft')
    expect(draft.images).toEqual([])
    expect(draft.notes).toContain('draft body')
    expect(draft.notes).toContain('shorter, mention MIT')
    expect(draft.notes).toContain('original post')
    expect((w.get('[data-testid=body-input]').element as HTMLTextAreaElement).value).toBe('Polished reply')
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'task:edit' }))
    await w.get('[data-testid=save]').trigger('click')
    expect(send).toHaveBeenCalledWith({ type: 'task:edit', taskId: 't1', body: 'Polished reply', points: 'shorter, mention MIT' })
  })

  it('AI polish keeps the draft and shows the error when the AI fails', async () => {
    send.mockImplementation(async (m: { type: string }) =>
      m.type === 'tasks:get' ? { tasks: [task()], state: 'connected' }
        : m.type === 'compose:draft' ? { ok: false, error: 'boom' } : { ok: true })
    const w = await mountApp()
    await w.get('[data-testid=edit]').trigger('click')
    await w.get('[data-testid=points-input]').setValue('punchier')
    await w.get('[data-testid=polish]').trigger('click')
    await flushPromises()
    expect((w.get('[data-testid=body-input]').element as HTMLTextAreaElement).value).toBe('draft body')
    expect(w.text()).toContain('boom')
  })

  it('AI polish is offered for X tasks only', async () => {
    reply([task({ channel: 'reddit', kind: 'original', title: 'T', community: 'x' })])
    const w = await mountApp()
    await w.get('[data-testid=edit]').trigger('click')
    expect(w.find('[data-testid=polish]').exists()).toBe(false)
    expect(w.find('[data-testid=points-input]').exists()).toBe(false)
  })

  it('Done marks an opened task posted; pending tasks have no Done', async () => {
    reply([task({ id: 'p' }), task({ id: 'o', status: 'opened' })])
    const w = await mountApp()
    const cards = w.findAll('[data-testid=card]')
    expect(cards[0].find('[data-testid=done]').exists()).toBe(false)
    await cards[1].get('[data-testid=done]').trigger('click')
    expect(send).toHaveBeenCalledWith({ type: 'task:done', taskId: 'o' })
  })

  it('manual link: rejects non-http(s), sends valid ones', async () => {
    reply([task({ status: 'opened' })])
    const w = await mountApp()
    await w.get('[data-testid=manual]').trigger('click')
    await w.get('[data-testid=link-input]').setValue('javascript:alert(1)')
    await w.get('[data-testid=link-submit]').trigger('click')
    expect(send.mock.calls.some((c) => c[0].type === 'task:link')).toBe(false)
    expect(w.text()).toContain('http://')
    await w.get('[data-testid=link-input]').setValue('https://x.com/me/status/9')
    await w.get('[data-testid=link-submit]').trigger('click')
    expect(send).toHaveBeenCalledWith({ type: 'task:link', taskId: 't1', url: 'https://x.com/me/status/9' })
  })

  it('skip is one click with no reason, from pending and from in-progress cards', async () => {
    reply([task(), task({ id: 't2', status: 'opened' })])
    const w = await mountApp()
    await w.get('[data-testid=pending] [data-testid=card] [data-testid=reject]').trigger('click')
    expect(send).toHaveBeenCalledWith({ type: 'task:reject', taskId: 't1' })
    await w.get('[data-testid=awaiting] [data-testid=card] [data-testid=reject]').trigger('click')
    expect(send).toHaveBeenCalledWith({ type: 'task:reject', taskId: 't2' })
    expect(w.find('[data-testid=reason-input]').exists()).toBe(false)
  })

  it('shows Chinese copy when the browser language is zh', async () => {
    setLang('zh-CN')
    reply([task({ reason: '帖子在找工具' })])
    const w = await mountApp()
    expect(w.get('[data-testid=stats]').text()).toBe('待发 1 · 今天已发 0')
    expect(w.get('[data-testid=go]').text()).toBe('去发')
    expect(w.text()).toContain('X · 回复')
    expect(w.text()).toContain('来自 Claude Code')
    expect(w.text()).toContain('还剩 31 小时')
    expect(w.get('[data-testid=reason]').text()).toBe('AI 的理由：帖子在找工具')
  })

  it('X icon opens the dialog (not shown while setup is needed)', async () => {
    reply([], { state: 'unpaired' })
    const hidden = await mountApp()
    expect(hidden.find('[data-testid="open-compose"]').exists()).toBe(false)
    reply([task()])
    const w = await mountApp()
    expect(w.find('[data-testid="compose-dialog"]').exists()).toBe(false)
    await w.find('[data-testid="open-compose"]').trigger('click')
    expect(w.find('[data-testid="compose-dialog"]').exists()).toBe(true)
    await w.find('[data-testid="close"]').trigger('click')
    expect(w.find('[data-testid="compose-dialog"]').exists()).toBe(false)
  })

  it('the learn button opens the analyze dialog once set up', async () => {
    reply([], { state: 'unpaired' })
    const hidden = await mountApp()
    expect(hidden.find('[data-testid="open-analyze"]').exists()).toBe(false)
    reply([task()])
    const w = await mountApp()
    await w.find('[data-testid="open-analyze"]').trigger('click')
    expect(w.find('[data-testid="analyze-dialog"]').exists()).toBe(true)
    await w.find('[data-testid="close"]').trigger('click')
    expect(w.find('[data-testid="analyze-dialog"]').exists()).toBe(false)
  })
})
