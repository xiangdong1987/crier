import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { Task } from '../core/task'

const send = vi.fn()
const getSettings = vi.fn()
const watchers = new Set<() => void>()
vi.mock('./api', () => ({
  send: (m: unknown) => send(m),
  getSettings: () => getSettings(),
  openUrl: vi.fn(),
  watchSnapshot: (cb: () => void) => {
    watchers.add(cb)
    return () => watchers.delete(cb)
  },
}))

import App from './App.vue'

const task = (over: Partial<Task> = {}): Task => ({
  id: 't1', kind: 'reply', channel: 'x', body: 'draft body', title: null, community: null,
  sourceUrl: 'https://x.com/a/status/1', sourceSummary: 'original post', status: 'pending',
  expiresAt: new Date(Date.now() + 31 * 3600_000).toISOString(), openedAt: null,
  channelEnabled: true, dashboardUrl: 'https://board.example.com/m/1', ...over,
})

function reply(tasks: Task[], extra: Record<string, unknown> = {}) {
  send.mockImplementation(async (m: { type: string }) =>
    m.type === 'tasks:get' ? { tasks, authError: false, ...extra } : { ok: true })
}

async function mountApp() {
  const w = mount(App)
  await flushPromises()
  return w
}

const setLang = (l: string) => Object.defineProperty(navigator, 'language', { value: l, configurable: true })

enableAutoUnmount(afterEach)

beforeEach(() => {
  send.mockReset()
  getSettings.mockReset()
  getSettings.mockResolvedValue({ apiBaseUrl: 'https://api.example.com', dashboardUrl: 'https://board.example.com', product: 'p', pollMinutes: 5 })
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

  it('splits tasks into pending and awaiting groups', async () => {
    reply([task({ id: 'a' }), task({ id: 'b' }), task({ id: 'c', status: 'opened', openedAt: new Date(Date.now() - 12 * 60_000).toISOString() })])
    const w = await mountApp()
    expect(w.findAll('[data-testid=pending] [data-testid=card]')).toHaveLength(2)
    expect(w.findAll('[data-testid=awaiting] [data-testid=card]')).toHaveLength(1)
    expect(w.text()).toContain('Pending 2')
    expect(w.text()).toContain('Awaiting link 1')
    expect(w.text()).toContain('Opened 12 min ago')
  })

  it('disables Open when the channel is off and says why', async () => {
    reply([task({ channelEnabled: false })])
    const w = await mountApp()
    expect(w.get('[data-testid=go]').attributes('disabled')).toBeDefined()
    expect(w.text()).toContain('Channel is turned off')
  })

  it('shows the re-login hint and dashboard link on authError', async () => {
    reply([], { authError: true })
    const w = await mountApp()
    expect(w.text()).toContain('login expired')
    expect(w.get('a[data-testid=dashboard-link]').attributes('href')).toBe('https://board.example.com')
  })

  it('guides to settings when not configured', async () => {
    getSettings.mockResolvedValue(null)
    reply([])
    const w = await mountApp()
    expect(w.text()).toContain('not set up')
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

  it('Open copies the body synchronously then sends task:open', async () => {
    reply([task()])
    const w = await mountApp()
    await w.get('[data-testid=go]').trigger('click')
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('draft body')
    expect(send).toHaveBeenCalledWith({ type: 'task:open', taskId: 't1', reopen: false })
  })

  it('Open again sends reopen:true and still works if the clipboard fails', async () => {
    ;(navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('denied'))
    reply([task({ status: 'opened', openedAt: new Date().toISOString() })])
    const w = await mountApp()
    await w.get('[data-testid=reopen]').trigger('click')
    await flushPromises()
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('draft body')
    expect(send).toHaveBeenCalledWith({ type: 'task:open', taskId: 't1', reopen: true })
  })

  it('manual link: rejects non-http(s), sends valid ones', async () => {
    reply([task({ status: 'opened', openedAt: new Date().toISOString() })])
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

  it('reject sends task:reject with the reason', async () => {
    reply([task()])
    const w = await mountApp()
    await w.get('[data-testid=reject]').trigger('click')
    await w.get('[data-testid=reason-input]').setValue('off topic')
    await w.get('[data-testid=reject-confirm]').trigger('click')
    expect(send).toHaveBeenCalledWith({ type: 'task:reject', taskId: 't1', reason: 'off topic' })
  })

  it('shows Chinese copy when the browser language is zh', async () => {
    setLang('zh-CN')
    reply([task()])
    const w = await mountApp()
    expect(w.text()).toContain('待发 1')
    expect(w.get('[data-testid=go]').text()).toBe('去发')
  })
})
