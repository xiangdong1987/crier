import type { StoredTask } from '@crier/protocol'
import { t } from '../../i18n'
import { fileFromChunks, fillField, replaceEditableText, setEditableText, setInputFiles } from '../dom'
import type { FillOptions, FillResult, PlatformAdapter, PrepareCtx, PrepareResult } from '../types'
import { XHS_NEXT_TEXT, XHS_SELECTORS as SEL } from './selectors'

const PAGE_WAIT_MS = 15_000
const GENERATE_WAIT_MS = 30_000
const STEP_MS = 250
const CARD_TEXT_MAX = 60
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

/** Poll until `find` returns an element or `ms` passes. */
async function waitFor<T>(ctx: PrepareCtx, ms: number, find: () => T | null): Promise<T | null> {
  const start = ctx.now()
  for (;;) {
    const el = find()
    if (el) return el
    if (ctx.now() - start >= ms) return null
    await ctx.sleep(STEP_MS)
  }
}

/** Text for the 文字配图 card: the title, else the first body line, at most 60 characters. */
function cardText(task: StoredTask): string {
  const src = task.title?.trim() || task.body.trim().split('\n')[0].trim()
  return [...src].slice(0, CARD_TEXT_MAX).join('')
}

async function uploadImages(task: StoredTask, ctx: PrepareCtx, input: HTMLInputElement): Promise<PrepareResult> {
  ctx.toast(t('xhsUploading', { n: task.imageCount }))
  const files: File[] = []
  for (let i = 0; i < task.imageCount; i++) {
    const img = await ctx.image(i)
    if (!img) return { ok: false }
    files.push(fileFromChunks(`crier-${i + 1}.${EXT[img.mime] ?? 'png'}`, img.mime, img.chunks))
  }
  setInputFiles(input, files)
  return { ok: true }
}

async function textCard(task: StoredTask, ctx: PrepareCtx): Promise<PrepareResult> {
  const doc = ctx.doc
  const button = doc.querySelector<HTMLElement>(SEL.textCardButton)
  if (!button) return { ok: false }
  ctx.toast(t('xhsTextCard'))
  const text = cardText(task)
  button.click()
  const editor = await waitFor(ctx, PAGE_WAIT_MS, () => doc.querySelector<HTMLElement>(SEL.cardEditor))
  if (!editor) return { ok: false }
  setEditableText(editor, text)
  const generate = await waitFor(ctx, PAGE_WAIT_MS, () => doc.querySelector<HTMLElement>(SEL.generateButton))
  if (!generate) return { ok: false }
  generate.click()
  const next = await waitFor(ctx, GENERATE_WAIT_MS, () =>
    [...doc.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === XHS_NEXT_TEXT) ?? null)
  if (!next) return { ok: false }
  next.click()
  return { ok: true, replaceBody: text }
}

export const xiaohongshuAdapter: PlatformAdapter = {
  matches(url) {
    try {
      const host = new URL(url).hostname
      return host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com')
    } catch {
      return false
    }
  },
  // Opens on the image-note tab; its title and body editor appear only after an image is added.
  buildTarget: () => 'https://creator.xiaohongshu.com/publish/publish?from=menu&target=image',
  waitHint: 'xhsUploadFirst',
  prepareFailHint: 'xhsAutoImageFailed',

  /** Add the task's images, or make a 文字配图 text card when it has none. */
  async prepare(task, ctx) {
    const doc = ctx.doc
    const ready = await waitFor(ctx, PAGE_WAIT_MS, () =>
      doc.querySelector(SEL.bodyEditor) ? 'editor' : doc.querySelector<HTMLInputElement>(SEL.uploadInput) ? 'upload' : null)
    if (ready === 'editor') return { ok: true }
    if (!ready) return { ok: false }
    if (task.imageCount > 0) return uploadImages(task, ctx, doc.querySelector<HTMLInputElement>(SEL.uploadInput)!)
    return textCard(task, ctx)
  },

  async fill(task: StoredTask, doc: Document, opts: FillOptions = {}): Promise<FillResult> {
    const body = doc.querySelector<HTMLElement>(SEL.bodyEditor)
    const title = doc.querySelector<HTMLElement>(SEL.titleInput)
    if (!body && !title) return { filled: false, missingTitle: false }
    const missingTitle = task.title === null || !title
    if (title && task.title !== null) fillField(title, task.title)
    if (body) {
      const current = (body.textContent ?? '').trim()
      if (opts.replaceBody !== undefined && current === opts.replaceBody.trim()) replaceEditableText(body, task.body)
      else fillField(body, task.body)
    }
    return { filled: true, missingTitle }
  },

  baselineLinks: () => new Set(),
  detectPublished: () => null,
}
