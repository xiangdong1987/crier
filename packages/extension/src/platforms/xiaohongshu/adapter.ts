import type { StoredTask } from '@crier/protocol'
import { fillField } from '../dom'
import type { FillResult, PlatformAdapter } from '../types'
import { XHS_SELECTORS as SEL } from './selectors'

export const xiaohongshuAdapter: PlatformAdapter = {
  matches(url) {
    try {
      const host = new URL(url).hostname
      return host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com')
    } catch {
      return false
    }
  },
  // Opens on the image-note tab; its title and body editor appear only after an image is uploaded.
  buildTarget: () => 'https://creator.xiaohongshu.com/publish/publish?from=menu&target=image',
  waitHint: 'xhsUploadFirst',

  async fill(task: StoredTask, doc: Document): Promise<FillResult> {
    const body = doc.querySelector<HTMLElement>(SEL.bodyEditor)
    const title = doc.querySelector<HTMLElement>(SEL.titleInput)
    if (!body && !title) return { filled: false, missingTitle: false }
    const missingTitle = task.title === null || !title
    if (title && task.title !== null) fillField(title, task.title)
    if (body) fillField(body, task.body)
    return { filled: true, missingTitle }
  },

  baselineLinks: () => new Set(),
  detectPublished: () => null,
}
