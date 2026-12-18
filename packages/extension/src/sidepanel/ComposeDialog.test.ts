import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

const send = vi.fn()
vi.mock('./api', () => ({ send: (m: unknown) => send(m) }))
vi.mock('../core/imageEncode', () => ({ encodeForAi: vi.fn(async () => 'QQ==') }))
const copyText = vi.fn(async (_t: string) => true)
vi.mock('./files', () => ({ fileToBase64: vi.fn(async () => 'T1JJRw=='), copyText: (t: string) => copyText(t) }))

import ComposeDialog from './ComposeDialog.vue'
import { encodeForAi } from '../core/imageEncode'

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
  copyText.mockClear()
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
    pasteFiles(w, [png()])
    await w.find('[data-testid="notes"]').setValue('n')
    await polishBtn(w).trigger('click')
    await flushPromises()
    await w.find('[data-testid="rewrite"]').trigger('click')
    await flushPromises()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0]).toEqual({ type: 'compose:draft', notes: 'n', images: ['QQ=='] })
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
    expect(w.find('.alert').text()).toBe('crier-mcp is not running. It starts with your AI client; Crier reconnects every 30 seconds.')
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
    send.mockResolvedValueOnce({ ok: true, body: 'Polished' }).mockResolvedValueOnce({ ok: true, result: 'filled' })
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
      send.mockResolvedValueOnce({ ok: true, body: 'P' }).mockResolvedValueOnce({ ok: true, result: 'filled' })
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
      send.mockResolvedValueOnce({ ok: true, body: 'P' }).mockResolvedValueOnce({ ok: true, result: 'copied' })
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

  it('opened (tab open, nothing filled) keeps the text, copies it, and stays open', async () => {
    send.mockResolvedValueOnce({ ok: true, body: 'P' }).mockResolvedValueOnce({ ok: true, result: 'opened' })
    const w = await mountDialog()
    await w.find('[data-testid="notes"]').setValue('n')
    await polishBtn(w).trigger('click')
    await flushPromises()
    await w.find('[data-testid="result"]').setValue('Edited')
    await w.find('[data-testid="post"]').trigger('click')
    await flushPromises()
    expect(copyText).toHaveBeenCalledWith('Edited')
    expect(w.find('.alert').text()).toBe('Opened X; your post is on the clipboard, paste it there')
    expect((w.find('[data-testid="result"]').element as HTMLTextAreaElement).value).toBe('Edited')
    expect(w.emitted('close')).toBeUndefined()
  })

  it('opened but the clipboard refuses: says to press Copy and stays open', async () => {
    copyText.mockResolvedValueOnce(false)
    send.mockResolvedValueOnce({ ok: true, body: 'P' }).mockResolvedValueOnce({ ok: true, result: 'opened' })
    const w = await mountDialog()
    await w.find('[data-testid="notes"]').setValue('n')
    await polishBtn(w).trigger('click')
    await flushPromises()
    await w.find('[data-testid="post"]').trigger('click')
    await flushPromises()
    expect(copyText).toHaveBeenCalledWith('P')
    expect(w.find('.alert').text()).toBe('X is open. Press Copy, then paste your post there')
    expect(w.find('[data-testid="result"]').exists()).toBe(true)
    expect(w.emitted('close')).toBeUndefined()
  })

  it('an open error shows composeFailed, keeps the text and copies it', async () => {
    send.mockResolvedValueOnce({ ok: true, body: 'P' }).mockResolvedValueOnce({ ok: false, error: 'could not open X' })
    const w = await mountDialog()
    await w.find('[data-testid="notes"]').setValue('n')
    await polishBtn(w).trigger('click')
    await flushPromises()
    await w.find('[data-testid="post"]').trigger('click')
    await flushPromises()
    expect(copyText).toHaveBeenCalledWith('P')
    expect(w.find('.alert').text()).toBe('Could not write the post: could not open X')
    expect(w.find('[data-testid="result"]').exists()).toBe(true)
  })

  it('the Copy button copies the current text', async () => {
    send.mockResolvedValueOnce({ ok: true, body: 'P' })
    const w = await mountDialog()
    await w.find('[data-testid="notes"]').setValue('n')
    await polishBtn(w).trigger('click')
    await flushPromises()
    await w.find('[data-testid="result"]').setValue('Edited')
    await w.find('[data-testid="copy"]').trigger('click')
    expect(copyText).toHaveBeenCalledWith('Edited')
  })

  it('Post on X is disabled while posting, and Polish and Rewrite with it', async () => {
    let done: (v: unknown) => void = () => {}
    send.mockResolvedValueOnce({ ok: true, body: 'P' }).mockReturnValueOnce(new Promise((r) => (done = r)))
    const w = await mountDialog()
    await w.find('[data-testid="notes"]').setValue('n')
    await polishBtn(w).trigger('click')
    await flushPromises()
    await w.find('[data-testid="post"]').trigger('click')
    await flushPromises()
    for (const id of ['post', 'polish', 'rewrite']) expect(w.find(`[data-testid="${id}"]`).attributes('disabled')).toBeDefined()
    done({ ok: true, result: 'copied' })
    await flushPromises()
    for (const id of ['post', 'polish', 'rewrite']) expect(w.find(`[data-testid="${id}"]`).attributes('disabled')).toBeUndefined()
  })

  it('Post on X is disabled while polishing', async () => {
    let done: (v: unknown) => void = () => {}
    send.mockResolvedValueOnce({ ok: true, body: 'P' }).mockReturnValueOnce(new Promise((r) => (done = r)))
    const w = await mountDialog()
    await w.find('[data-testid="notes"]').setValue('n')
    await polishBtn(w).trigger('click')
    await flushPromises()
    await w.find('[data-testid="rewrite"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="post"]').attributes('disabled')).toBeDefined()
    done({ ok: true, body: 'Q' })
    await flushPromises()
  })

  it('refuses images over 5 MB', async () => {
    const w = await mountDialog()
    pasteFiles(w, [new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' }), png('ok.png')])
    await flushPromises()
    expect(w.findAll('[data-testid="thumb"]')).toHaveLength(1)
    expect(w.find('.alert').text()).toBe('Images must be under 5 MB')
  })

  it('keeps the first 4 images and says so', async () => {
    const w = await mountDialog()
    pasteFiles(w, [1, 2, 3, 4, 5, 6].map((n) => png(`${n}.png`)))
    await flushPromises()
    expect(w.findAll('[data-testid="thumb"]')).toHaveLength(4)
    expect(w.find('.alert').text()).toBe('Up to 4 images')
  })

  it('a drop anywhere on the dialog adds the image', async () => {
    const w = await mountDialog()
    const ev = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown }
    ev.dataTransfer = { files: [png()] }
    w.find('[data-testid="compose-dialog"]').element.dispatchEvent(ev)
    await flushPromises()
    expect(ev.defaultPrevented).toBe(true)
    expect(w.findAll('[data-testid="thumb"]')).toHaveLength(1)
    const over = new Event('dragover', { bubbles: true, cancelable: true })
    w.find('.dialog-backdrop').element.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
  })

  it('maps offline and version mismatch to their usual messages', async () => {
    send.mockResolvedValue({ ok: false, error: 'offline' })
    const a = await mountDialog()
    await a.find('[data-testid="notes"]').setValue('n')
    await polishBtn(a).trigger('click')
    await flushPromises()
    expect(a.find('.alert').text()).toContain('crier-mcp is not running')
    const b = mount(ComposeDialog, { props: { state: 'offline', lastError: 'version_mismatch' }, attachTo: document.body })
    await b.find('[data-testid="notes"]').setValue('n')
    await polishBtn(b).trigger('click')
    await flushPromises()
    expect(b.find('.alert').text()).toContain('version mismatch')
  })

  it('tells how many AI copies were left out', async () => {
    vi.mocked(encodeForAi).mockResolvedValueOnce('QQ==').mockResolvedValueOnce(null)
    send.mockResolvedValue({ ok: true, body: 'P' })
    const w = await mountDialog()
    pasteFiles(w, [png('1.png'), png('2.png')])
    await w.find('[data-testid="notes"]').setValue('n')
    await polishBtn(w).trigger('click')
    await flushPromises()
    expect(send).toHaveBeenCalledWith({ type: 'compose:draft', notes: 'n', images: ['QQ=='] })
    expect(w.find('.alert').text()).toBe('(1 image(s) too large, left out)')
  })

  it('all images failed and no notes: skipped, not empty', async () => {
    vi.mocked(encodeForAi).mockResolvedValueOnce(null)
    send.mockResolvedValue({ ok: false, error: 'empty' })
    const w = await mountDialog()
    pasteFiles(w, [png()])
    await polishBtn(w).trigger('click')
    await flushPromises()
    expect(w.find('.alert').text()).toBe('(1 image(s) too large, left out)')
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
