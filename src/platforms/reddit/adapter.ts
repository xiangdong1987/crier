import type { Task } from '../../core/task'
import { fillField } from '../dom'
import type { FillResult, PlatformAdapter } from '../types'
import { REDDIT_SELECTORS as SEL } from './selectors'

const ORIGIN = 'https://www.reddit.com'
const POST_RE = /^\/r\/([^/]+)\/comments\/([^/]+)/

function postUrl(href: string): string | null {
  let path: string
  try {
    path = new URL(href, ORIGIN).pathname
  } catch {
    return null
  }
  const m = path.match(POST_RE)
  return m ? `${ORIGIN}/r/${m[1]}/comments/${m[2]}/` : null
}

function currentHref(doc: Document): string {
  return doc.defaultView?.location.href ?? doc.location?.href ?? ''
}

function currentUser(doc: Document): string | null {
  const href = doc.querySelector(SEL.currentUser)?.getAttribute('href')
  return href?.match(/^\/user\/([^/]+)/)?.[1] ?? null
}

const MATCH_LEN = 40

function norm(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase()
}

function commentLink(permalink: string): string {
  try {
    return new URL(permalink, ORIGIN).href
  } catch {
    return permalink
  }
}

export const redditAdapter: PlatformAdapter = {
  matches(url) {
    try {
      const host = new URL(url).hostname
      return host === 'reddit.com' || host.endsWith('.reddit.com')
    } catch {
      return false
    }
  },

  buildTarget(task: Task) {
    if (task.kind === 'reply') return task.sourceUrl ?? ORIGIN
    return task.community
      ? `${ORIGIN}/r/${encodeURIComponent(task.community.replace(/^r\//, ''))}/submit`
      : `${ORIGIN}/submit`
  },

  async fill(task: Task, doc: Document): Promise<FillResult> {
    if (task.kind === 'reply') {
      const box = doc.querySelector<HTMLElement>(SEL.replyEditor)
      if (!box) return { filled: false, missingTitle: false }
      fillField(box, task.body)
      return { filled: true, missingTitle: false }
    }
    const body = doc.querySelector<HTMLElement>(SEL.bodyEditor)
    const title = doc.querySelector<HTMLElement>(SEL.titleInput)
    if (!body && !title) return { filled: false, missingTitle: false }
    const missingTitle = task.title === null
    if (title && task.title !== null) fillField(title, task.title)
    if (body) fillField(body, task.body)
    return { filled: true, missingTitle }
  },

  baselineLinks(doc) {
    const out = new Set<string>()
    const here = postUrl(currentHref(doc))
    if (here) out.add(here)
    for (const c of doc.querySelectorAll(SEL.comment)) {
      out.add(commentLink(c.getAttribute('permalink') ?? ''))
    }
    return out
  },

  detectPublished(task, doc, baseline) {
    if (task.kind === 'original') {
      const link = postUrl(currentHref(doc))
      return link && !baseline.has(link) ? link : null
    }
    const me = currentUser(doc)
    if (!me) return null
    const needle = norm(task.body).slice(0, MATCH_LEN).trim()
    for (const c of doc.querySelectorAll(SEL.comment)) {
      if ((c.getAttribute('author') ?? '').toLowerCase() !== me.toLowerCase()) continue
      const link = commentLink(c.getAttribute('permalink') ?? '')
      if (!link || baseline.has(link)) continue
      const text = norm(c.querySelector(SEL.commentText)?.textContent ?? '')
      if (needle && text.includes(needle)) return link
    }
    return null
  },
}
