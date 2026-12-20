import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

const send = vi.fn()
vi.mock('./api', () => ({ send: (m: unknown) => send(m) }))

import AnalyzeDialog from './AnalyzeDialog.vue'

const LINK = 'https://x.com/SpaceX/status/2134363928826159404'

async function mountDialog() {
  const w = mount(AnalyzeDialog, { attachTo: document.body })
  await flushPromises()
  return w
}

enableAutoUnmount(afterEach)

beforeEach(() => {
  send.mockReset()
  Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true })
})

describe('AnalyzeDialog', () => {
  it('sends the link, shows where the note went, and clears the box for the next one', async () => {
    send.mockResolvedValue({ ok: true, note: 'analyses/2026-12-20-spacex-26159404.md' })
    const w = await mountDialog()
    await w.find('[data-testid="link"]').setValue(`  ${LINK}  `)
    await w.find('[data-testid="analyze"]').trigger('click')
    await flushPromises()
    expect(send).toHaveBeenCalledWith({ type: 'analyze:link', url: LINK })
    expect(w.find('[data-testid="done"]').text()).toContain('analyses/2026-12-20-spacex-26159404.md')
    expect((w.find('[data-testid="link"]').element as HTMLInputElement).value).toBe('')
  })

  it('checks the link before sending, and disables the button while it runs', async () => {
    const w = await mountDialog()
    await w.find('[data-testid="link"]').setValue('https://x.com/SpaceX')
    await w.find('[data-testid="analyze"]').trigger('click')
    expect(send).not.toHaveBeenCalled()
    expect(w.text()).toContain('That is not a link to a post on X')

    let finish: (v: unknown) => void = () => {}
    send.mockReturnValue(new Promise((r) => { finish = r }))
    await w.find('[data-testid="link"]').setValue(LINK)
    await w.find('[data-testid="analyze"]').trigger('click')
    expect(w.find('[data-testid="analyze"]').attributes('disabled')).toBeDefined()
    finish({ ok: true, note: 'a.md' })
    await flushPromises()
    expect(w.find('[data-testid="analyze"]').attributes('disabled')).toBeUndefined()
  })

  it('explains failures, and still names a note that was saved', async () => {
    const w = await mountDialog()
    send.mockResolvedValueOnce({ ok: false, error: 'not_found' })
    await w.find('[data-testid="link"]').setValue(LINK)
    await w.find('[data-testid="analyze"]').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Could not read that post')

    send.mockResolvedValueOnce({ ok: false, error: 'update' })
    await w.find('[data-testid="analyze"]').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Update Crier first')

    send.mockResolvedValueOnce({ ok: false, note: 'analyses/a.md', error: 'saved the analysis, but the patterns file was not updated: timed out' })
    await w.find('[data-testid="analyze"]').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('patterns file was not updated: timed out')
    expect(w.find('[data-testid="done"]').text()).toContain('analyses/a.md')
  })

  it('closes on × and Escape', async () => {
    const w = await mountDialog()
    await w.find('[data-testid="close"]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    await w.find('[data-testid="analyze-dialog"]').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(2)
  })
})
