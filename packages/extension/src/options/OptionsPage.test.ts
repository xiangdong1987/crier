import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { mkTask } from '../core/testing'

const sendMessage = vi.fn()
vi.mock('wxt/browser', () => ({
  browser: {
    runtime: { sendMessage: (m: unknown) => sendMessage(m), openOptionsPage: vi.fn() },
    storage: { session: { onChanged: { addListener: vi.fn(), removeListener: vi.fn() } } },
  },
}))

import OptionsPage from './OptionsPage.vue'

let state = 'unpaired'
let pairReply: unknown = { ok: true }

beforeEach(() => {
  state = 'unpaired'
  pairReply = { ok: true }
  sendMessage.mockReset().mockImplementation(async (m: { type: string }) => {
    if (m.type === 'conn:state') return { state }
    if (m.type === 'tasks:get') return { state, tasks: state === 'connected' ? [mkTask({ agent: 'Claude Code' }), mkTask({ id: 't2', agent: 'Codex' })] : [] }
    if (m.type === 'conn:pair') {
      if ((pairReply as { ok: boolean }).ok) state = 'connected'
      return pairReply
    }
    if (m.type === 'conn:unpair') { state = 'unpaired'; return { ok: true } }
  })
  Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true })
})

describe('options page', () => {
  it('pairs with a 6-digit code and shows connected with the sources', async () => {
    const w = mount(OptionsPage)
    await flushPromises()
    expect(w.get('[data-testid=state]').text()).toBe('Not paired')
    expect(w.find('[data-testid=setup]').exists()).toBe(true)
    expect(w.get('[data-testid=pair]').attributes('disabled')).toBeDefined()
    await w.get('[data-testid=code]').setValue(' 123456 ')
    await w.get('[data-testid=pair-form]').trigger('submit')
    await flushPromises()
    expect(sendMessage).toHaveBeenCalledWith({ type: 'conn:pair', code: '123456' })
    expect(w.get('[data-testid=state]').text()).toBe('Connected · Sources: Claude Code, Codex')
    expect(w.find('[data-testid=code]').exists()).toBe(false)
  })

  it('explains a wrong code', async () => {
    pairReply = { ok: false, error: 'bad_code' }
    const w = mount(OptionsPage)
    await flushPromises()
    await w.get('[data-testid=code]').setValue('000000')
    await w.get('[data-testid=pair-form]').trigger('submit')
    await flushPromises()
    expect(w.text()).toContain('wrong or expired')
  })

  it('shows a rejected pairing as invalid with the code input', async () => {
    state = 'bad_key'
    const w = mount(OptionsPage)
    await flushPromises()
    expect(w.get('[data-testid=state]').text()).toBe('Pairing is no longer valid')
    expect(w.get('[data-testid=dot]').classes()).toContain('dot-bad')
    expect(w.find('[data-testid=code]').exists()).toBe(true)
  })

  it('disconnect sends conn:unpair', async () => {
    state = 'connected'
    const w = mount(OptionsPage)
    await flushPromises()
    await w.get('[data-testid=unpair]').trigger('click')
    await flushPromises()
    expect(sendMessage).toHaveBeenCalledWith({ type: 'conn:unpair' })
    expect(w.get('[data-testid=state]').text()).toBe('Not paired')
  })

  it('shows Chinese copy when the browser language is zh', async () => {
    Object.defineProperty(navigator, 'language', { value: 'zh-CN', configurable: true })
    state = 'connected'
    const w = mount(OptionsPage)
    await flushPromises()
    expect(w.get('[data-testid=state]').text()).toBe('已连接 · 来源：Claude Code, Codex')
    expect(w.get('[data-testid=unpair]').text()).toBe('断开')
  })
})
