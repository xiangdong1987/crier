import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const request = vi.fn()
const saveSettings = vi.fn()
vi.mock('wxt/browser', () => ({ browser: { permissions: { request: (...a: unknown[]) => request(...a) } } }))
vi.mock('../core/settings', async (orig) => ({
  ...(await orig<typeof import('../core/settings')>()),
  loadSettings: async () => null,
  saveSettings: (s: unknown) => saveSettings(s),
}))

import OptionsPage from './OptionsPage.vue'

async function fill(w: ReturnType<typeof mount>, v: Record<string, string>) {
  for (const [k, val] of Object.entries(v)) await w.get(`[data-testid=${k}]`).setValue(val)
}

beforeEach(() => {
  request.mockReset().mockResolvedValue(true)
  saveSettings.mockReset()
  Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true })
})

describe('options page', () => {
  it('requests both origins in the click handler, then saves; empty poll minutes -> default 5', async () => {
    const w = mount(OptionsPage)
    await flushPromises()
    await fill(w, { api: 'http://localhost:3100/', dashboard: 'http://localhost:5273', product: 'p', poll: '' })
    await w.get('[data-testid=save]').trigger('click')
    expect(request).toHaveBeenCalledWith({ origins: ['http://localhost:3100/*', 'http://localhost:5273/*'] })
    await flushPromises()
    expect(saveSettings).toHaveBeenCalledWith({ apiBaseUrl: 'http://localhost:3100', dashboardUrl: 'http://localhost:5273', product: 'p', pollMinutes: 5 })
  })

  it('does not save when permission is denied', async () => {
    request.mockResolvedValue(false)
    const w = mount(OptionsPage)
    await flushPromises()
    await fill(w, { api: 'https://a.example.com', product: 'p' })
    await w.get('[data-testid=save]').trigger('click')
    await flushPromises()
    expect(saveSettings).not.toHaveBeenCalled()
    expect(w.text()).toContain('Permission was denied')
  })

  it('shows validation messages and never asks for permission on invalid input', async () => {
    const w = mount(OptionsPage)
    await flushPromises()
    await fill(w, { api: 'not a url', product: '' })
    await w.get('[data-testid=save]').trigger('click')
    await flushPromises()
    expect(request).not.toHaveBeenCalled()
    expect(w.text()).toContain('API base URL must start with')
    expect(w.text()).toContain('Product is required')
  })
})
