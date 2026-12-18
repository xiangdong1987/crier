import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

const send = vi.fn()
vi.mock('./api', () => ({ send: (m: unknown) => send(m) }))
vi.mock('../core/imageEncode', () => ({ encodeForAi: vi.fn(async () => 'QQ==') }))
vi.mock('./files', () => ({ fileToBase64: vi.fn(async () => 'T1JJRw==') }))

import ComposeDialog from './ComposeDialog.vue'

const png = (name = 'a.png') => new File(['x'], name, { type: 'image/png' })

function pasteFiles(w: ReturnType<typeof mount>, files: File[]) {
  const ev = new Event('paste', { bubbles: true }) as Event & { clipboardData: unknown }
  ev.clipboardData = { files, items: files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f })) }
  w.find('[data-testid="compose-dialog"]').element.dispatchEvent(ev)
}

async function mountDialog() {
  const w = mount(ComposeDialog, { attachTo: document.body })
  await flushPromises()
  return w
}

const polishBtn = (w: ReturnType<typeof mount>) => w.find('[data-testid="polish"]')

enableAutoUnmount(afterEach)

beforeEach(() => {
  send.mockReset()
  Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true })
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
})

describe('ComposeDialog', () => {
  it('adds pasted images, at most 4', async () => {
    const w = await mountDialog()
    pasteFiles(w, [png('1.png'), png('2.png'), png('3.png')])
    pasteFiles(w, [png('4.png'), png('5.png')])
    await flushPromises()
    expect(w.findAll('[data-testid="thumb"]')).toHaveLength(4)
  })

  it('refuses gif and non-images', async () => {
    const w = await mountDialog()
    pasteFiles(w, [new File(['x'], 'a.gif', { type: 'image/gif' }), new File(['x'], 'a.txt', { type: 'text/plain' })])
    await flushPromises()
    expect(w.findAll('[data-testid="thumb"]')).toHaveLength(0)
    expect(w.find('.alert').text()).toBe('Only PNG, JPEG or WebP images')
  })

  it('polish sends notes and AI copies and shows the result', async () => {
    send.mockResolvedValue({ ok: true, body: 'Polished' })
    const w = await mountDialog()
    pasteFiles(w, [png()])
    await w.find('[data-testid="notes"]').setValue('my notes')
    await polishBtn(w).trigger('click')
    await flushPromises()
    expect(send).toHaveBeenCalledWith({ type: 'compose:draft', notes: 'my notes', images: ['QQ=='] })
    expect((w.find('[data-testid="result"]').element as HTMLTextAreaElement).value).toBe('Polished')
    expect(w.find('[data-testid="rewrite"]').exists()).toBe(true)
    expect(w.find('[data-testid="post"]').exists()).toBe(true)
  })

  it('rewrite sends again and replaces the result', async () => {
    send.mockResolvedValueOnce({ ok: true, body: 'one' }).mockResolvedValueOnce({ ok: true, body: 'two' })
    const w = await mountDialog()
    await w.find('[data-testid="notes"]').setValue('n')
    await polishBtn(w).trigger('click')
    await flushPromises()
    await w.find('[data-testid="rewrite"]').trigger('click')
    await flushPromises()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0]).toEqual({ type: 'compose:draft', notes: 'n', images: [] })
    expect((w.find('[data-testid="result"]').element as HTMLTextAreaElement).value).toBe('two')
  })

  it('shows update and offline errors and lets you retry', async () => {
    send.mockResolvedValueOnce({ ok: false, error: 'update' })
      .mockResolvedValueOnce({ ok: false, error: 'offline' })
      .mockResolvedValueOnce({ ok: true, body: 'ok now' })
    const w = await mountDialog()
    await w.find('[data-testid="notes"]').setValue('n')
    await polishBtn(w).trigger('click')
    await flushPromises()
    expect(w.find('.alert').text()).toBe('Update Crier first: run npx -y crier-mcp setup')
    await polishBtn(w).trigger('click')
    await flushPromises()
    expect(w.find('.alert').text()).toBe('Could not write the post: offline')
    await polishBtn(w).trigger('click')
    await flushPromises()
    expect(w.find('.alert').exists()).toBe(false)
    expect((w.find('[data-testid="result"]').element as HTMLTextAreaElement).value).toBe('ok now')
  })

  it('shows the empty error', async () => {
    send.mockResolvedValue({ ok: false, error: 'empty' })
    const w = await mountDialog()
    await polishBtn(w).trigger('click')
    await flushPromises()
    expect(w.find('.alert').text()).toBe('Write a few notes or paste a screenshot first')
  })

  it('disables polish with a spinner while busy', async () => {
    let done: (v: unknown) => void = () => {}
    send.mockReturnValue(new Promise((r) => (done = r)))
    const w = await mountDialog()
    await w.find('[data-testid="notes"]').setValue('n')
    await polishBtn(w).trigger('click')
    await flushPromises()
    expect(polishBtn(w).attributes('disabled')).toBeDefined()
    expect(w.find('[data-testid="spinner"]').exists()).toBe(true)
    done({ ok: true, body: 'x' })
    await flushPromises()
    expect(polishBtn(w).attributes('disabled')).toBeUndefined()
  })

  it('post on X sends the edited text and original images', async () => {
    send.mockResolvedValueOnce({ ok: true, body: 'Polished' }).mockResolvedValueOnce({ ok: true, filled: true })
    const w = await mountDialog()
    pasteFiles(w, [png('shot.png')])
    await w.find('[data-testid="notes"]').setValue('n')
    await polishBtn(w).trigger('click')
    await flushPromises()
    await w.find('[data-testid="result"]').setValue('Edited')
    await w.find('[data-testid="post"]').trigger('click')
    await flushPromises()
    expect(send).toHaveBeenLastCalledWith({
      type: 'compose:open', text: 'Edited', images: [{ name: 'shot.png', type: 'image/png', data: 'T1JJRw==' }],
    })
    expect(w.find('.alert').text()).toBe('Opened X with your post. Check it, then press Post.')
  })

  it('closes after 1.5 s once X is filled', async () => {
    vi.useFakeTimers()
    try {
      send.mockResolvedValueOnce({ ok: true, body: 'P' }).mockResolvedValueOnce({ ok: true, filled: true })
      const w = await mountDialog()
      await w.find('[data-testid="notes"]').setValue('n')
      await polishBtn(w).trigger('click')
      await flushPromises()
      await w.find('[data-testid="post"]').trigger('click')
      await flushPromises()
      expect(w.emitted('close')).toBeUndefined()
      vi.advanceTimersByTime(1500)
      expect(w.emitted('close')).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('copied fallback keeps the dialog open', async () => {
    vi.useFakeTimers()
    try {
      send.mockResolvedValueOnce({ ok: true, body: 'P' }).mockResolvedValueOnce({ ok: true, filled: false })
      const w = await mountDialog()
      await w.find('[data-testid="notes"]').setValue('n')
      await polishBtn(w).trigger('click')
      await flushPromises()
      await w.find('[data-testid="post"]').trigger('click')
      await flushPromises()
      vi.advanceTimersByTime(5000)
      expect(w.find('.alert').text()).toBe('Opened X; your post is on the clipboard, paste it there')
      expect(w.emitted('close')).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('Esc and × close the dialog and revoke image URLs', async () => {
    const w = await mountDialog()
    pasteFiles(w, [png()])
    await flushPromises()
    await w.find('[data-testid="close"]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x')
    await w.find('[data-testid="compose-dialog"]').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(2)
  })

  it('removing a thumbnail revokes its URL', async () => {
    const w = await mountDialog()
    pasteFiles(w, [png()])
    await flushPromises()
    await w.find('[data-testid="thumb-remove"]').trigger('click')
    expect(w.findAll('[data-testid="thumb"]')).toHaveLength(0)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x')
  })
})
