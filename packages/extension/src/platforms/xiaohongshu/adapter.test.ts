import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { StoredTask } from '@crier/protocol'
import { mkTask } from '../../core/testing'
import type { PrepareCtx } from '../types'
import { xiaohongshuAdapter as x } from './adapter'

function task(over: Partial<StoredTask> = {}): StoredTask {
  return mkTask({
    id: 't1', kind: 'original', channel: 'xiaohongshu', body: 'Body text', title: 'A title', community: null,
    ...over,
  })
}
function load(): Document {
  document.body.innerHTML = readFileSync('src/platforms/xiaohongshu/fixtures/publish.html', 'utf8')
  return document
}

describe('xiaohongshu', () => {
  it('target', () => {
    expect(x.buildTarget(task())).toBe('https://creator.xiaohongshu.com/publish/publish?from=menu&target=image')
  })
  it('fills title and body', async () => {
    const doc = load()
    expect(await x.fill(task(), doc)).toEqual({ filled: true, missingTitle: false })
    expect((doc.querySelector('input[placeholder*="标题"]') as HTMLInputElement).value).toBe('A title')
    expect(doc.querySelector('.tiptap.ProseMirror')!.textContent).toBe('Body text')
    expect((doc.querySelector('.d-select-content input') as HTMLInputElement).value).toBe('')
  })
  it('before an image is uploaded (no editor yet): not filled', async () => {
    document.body.innerHTML = '<div class="upload-wrapper"><input class="upload-input" type="file" /></div>'
    expect(await x.fill(task(), document)).toEqual({ filled: false, missingTitle: false })
  })
  it('asks the user to upload an image while waiting', () => {
    expect(x.waitHint).toBe('xhsUploadFirst')
  })
  it('null title: body only', async () => {
    const doc = load()
    expect(await x.fill(task({ title: null }), doc)).toEqual({ filled: true, missingTitle: true })
    expect((doc.querySelector('input[placeholder*="标题"]') as HTMLInputElement).value).toBe('')
    expect(doc.querySelector('.tiptap.ProseMirror')!.textContent).toBe('Body text')
  })
  it('title input not found: body filled, missingTitle', async () => {
    const doc = load()
    doc.querySelector('input[placeholder*="标题"]')!.remove()
    expect(await x.fill(task(), doc)).toEqual({ filled: true, missingTitle: true })
  })
  it('never detects', () => {
    expect(x.baselineLinks(document).size).toBe(0)
    expect(x.detectPublished(task(), document, new Set())).toBeNull()
  })
})

/** A test context with a fake clock; `image` answers from `images` (null = daemon refused). */
function ctx(images: ({ mime: string; chunks: string[] } | null)[] = []) {
  let t = 0
  const c: PrepareCtx & { toasts: string[] } = {
    doc: document,
    toasts: [],
    image: vi.fn(async (i: number) => images[i] ?? null),
    toast: (m) => { c.toasts.push(m) },
    now: () => t,
    sleep: async (ms) => { t += ms; await Promise.resolve() },
  }
  return c
}

/** The upload page before any image: the file input and the 文字配图 button. */
function uploadPage(): HTMLInputElement {
  document.body.innerHTML = `<div class="upload-wrapper"><input class="upload-input" type="file" multiple accept=".jpg,.jpeg,.png,.webp" />
    <div class="image-upload-buttons"><button class="upload-button text2image-button"><span>文字配图</span></button></div></div>`
  return document.querySelector('input.upload-input') as HTMLInputElement
}

describe('xiaohongshu prepare: images', () => {
  it('fetches every image and puts them all into the upload input at once', async () => {
    const input = uploadPage()
    let files: File[] = []
    Object.defineProperty(input, 'files', { configurable: true, get: () => files, set: (v: File[]) => { files = [...v] } })
    const changed = vi.fn()
    input.addEventListener('change', changed)
    vi.stubGlobal('DataTransfer', class { list: File[] = []; items = { add: (f: File) => { this.list.push(f) } }; get files() { return this.list } })
    try {
      const c = ctx([{ mime: 'image/png', chunks: ['AAEC', 'AwQ='] }, { mime: 'image/webp', chunks: ['BQ=='] }])
      expect(await x.prepare!(task({ imageCount: 2 }), c)).toEqual({ ok: true })
      expect(files.map((f) => [f.name, f.type])).toEqual([['crier-1.png', 'image/png'], ['crier-2.webp', 'image/webp']])
      expect([...new Uint8Array(await files[0].arrayBuffer())]).toEqual([0, 1, 2, 3, 4])
      expect(changed).toHaveBeenCalledTimes(1)
      expect(c.toasts).toEqual(['Uploading 2 image(s)…'])
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('fails without touching the input when an image cannot be fetched', async () => {
    const input = uploadPage()
    const changed = vi.fn()
    input.addEventListener('change', changed)
    expect(await x.prepare!(task({ imageCount: 2 }), ctx([{ mime: 'image/png', chunks: ['AA=='] }, null]))).toEqual({ ok: false })
    expect(changed).not.toHaveBeenCalled()
  })
  it('fails when the upload page never shows up', async () => {
    document.body.innerHTML = '<div>loading</div>'
    expect(await x.prepare!(task({ imageCount: 1 }), ctx([{ mime: 'image/png', chunks: ['AA=='] }]))).toEqual({ ok: false })
  })
  it('does nothing when the editor is already there (draft restored)', async () => {
    load()
    expect(await x.prepare!(task({ imageCount: 1 }), ctx())).toEqual({ ok: true })
  })
})

describe('xiaohongshu prepare: text card', () => {
  /** Simulates the three real steps: card editor -> 生成图片 -> 预览图片 with 下一步 -> editor with the card text as body. */
  function wirePage() {
    uploadPage()
    document.querySelector('.text2image-button')!.addEventListener('click', () => {
      document.body.innerHTML = `<div class="text-editor-container cover"><div class="editor-content content-mode"><div class="tiptap-container cover-mode">
        <div contenteditable="true" class="tiptap ProseMirror"><p class="is-empty"><br /></p></div></div></div>
        <div class="text-content"><div class="edit-text-button-container"><div class="edit-text-button"><span class="edit-text-button-text">生成图片</span></div></div></div></div>`
      document.querySelector('.edit-text-button')!.addEventListener('click', () => {
        const text = document.querySelector('.tiptap.ProseMirror')!.textContent
        document.body.innerHTML = '<div class="preview"><button class="d-button custom-button bg-red"><div class="d-button-content"><span class="d-text">下一步</span></div></button></div>'
        document.querySelector('button')!.addEventListener('click', () => {
          load()
          document.querySelector('.edit-container .tiptap.ProseMirror')!.innerHTML = `<p>${text}</p>`
        })
      })
    })
  }
  it('runs 文字配图 with the title as card text and asks fill to replace the copied body', async () => {
    wirePage()
    const c = ctx()
    expect(await x.prepare!(task({ title: 'A title' }), c)).toEqual({ ok: true, replaceBody: 'A title' })
    expect(document.querySelector('.edit-container .tiptap.ProseMirror')!.textContent).toBe('A title')
    expect(c.toasts).toEqual(['Making a text-card cover…'])
    expect(c.image).not.toHaveBeenCalled()
  })
  it('uses the first body line (60 chars max) when there is no title', async () => {
    wirePage()
    const body = `${'长'.repeat(70)}\nsecond line`
    expect(await x.prepare!(task({ title: null, body }), ctx())).toEqual({ ok: true, replaceBody: '长'.repeat(60) })
  })
  it('fails when the 文字配图 button is missing', async () => {
    document.body.innerHTML = '<div class="upload-wrapper"><input class="upload-input" type="file" /></div>'
    expect(await x.prepare!(task(), ctx())).toEqual({ ok: false })
  })
  it('fails when 下一步 never appears', async () => {
    uploadPage()
    document.querySelector('.text2image-button')!.addEventListener('click', () => {
      document.body.innerHTML = '<div class="text-editor-container"><div contenteditable="true" class="tiptap ProseMirror"></div><div class="edit-text-button"></div></div>'
    })
    expect(await x.prepare!(task(), ctx())).toEqual({ ok: false })
  })
})

describe('xiaohongshu fill after a text card', () => {
  it('replaces a body equal to the card text with the real body', async () => {
    const doc = load()
    doc.querySelector('.edit-container .tiptap.ProseMirror')!.innerHTML = '<p>A title</p>'
    expect(await x.fill(task(), doc, { replaceBody: 'A title' })).toEqual({ filled: true, missingTitle: false })
    expect(doc.querySelector('.edit-container .tiptap.ProseMirror')!.textContent).toBe('Body text')
  })
  it('leaves a body the user already changed', async () => {
    const doc = load()
    doc.querySelector('.edit-container .tiptap.ProseMirror')!.innerHTML = '<p>my own words</p>'
    await x.fill(task(), doc, { replaceBody: 'A title' })
    expect(doc.querySelector('.edit-container .tiptap.ProseMirror')!.textContent).toBe('my own words')
  })
  it('never fills the card editor of the 文字配图 step', async () => {
    document.body.innerHTML = '<div class="text-editor-container"><div contenteditable="true" class="tiptap ProseMirror"></div></div>'
    expect(await x.fill(task(), document)).toEqual({ filled: false, missingTitle: false })
  })
})
