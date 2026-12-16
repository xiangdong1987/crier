import type { StoredTask } from '@crier/protocol'
import type { FillResult, PlatformAdapter } from '../types'
import { matchesDraft, setEditableText } from '../dom'
import { X_SELECTORS } from './selectors'

const INTENT_URL = 'https://twitter.com/intent/tweet'
const STATUS_RE = /^\/([^/]+)\/status\/(\d+)/

function extractTweetId(sourceUrl: string): string | null {
  return sourceUrl.match(/(?:x\.com|twitter\.com)\/[^/]+\/status\/(\d+)/)?.[1] ?? null
}

/** Parse an href into [user, id]; null when it is not a status link. */
function parseStatus(href: string): { user: string; id: string } | null {
  let path: string
  try {
    path = new URL(href, 'https://x.com').pathname
  } catch {
    return null
  }
  const m = path.match(STATUS_RE)
  return m ? { user: m[1], id: m[2] } : null
}

function normalized(user: string, id: string): string {
  return `https://x.com/${user}/status/${id}`
}

function currentUser(doc: Document): string | null {
  const href = doc.querySelector(X_SELECTORS.profileLink)?.getAttribute('href')
  const user = href?.split('/').filter(Boolean)[0]
  return user ?? null
}

/** The rendered post with this status id, when its text starts like the draft. */
function postMatchesDraft(doc: Document, id: string, draft: string): boolean {
  for (const article of doc.querySelectorAll(X_SELECTORS.article)) {
    const ownsId = [...article.querySelectorAll(X_SELECTORS.statusLink)].some(
      (a) => parseStatus(a.getAttribute('href') ?? '')?.id === id,
    )
    if (!ownsId) continue
    if (matchesDraft(draft, article.querySelector(X_SELECTORS.tweetText)?.textContent ?? '')) return true
  }
  return false
}

export const xAdapter: PlatformAdapter = {
  matches(url) {
    try {
      const host = new URL(url).hostname
      return host === 'x.com' || host === 'twitter.com' || host.endsWith('.x.com') || host.endsWith('.twitter.com')
    } catch {
      return false
    }
  },

  buildTarget(task: StoredTask) {
    const params = new URLSearchParams({ text: task.body })
    if (task.kind === 'reply' && task.sourceUrl) {
      const id = extractTweetId(task.sourceUrl)
      if (id) params.set('in_reply_to', id)
    }
    return `${INTENT_URL}?${params.toString()}`
  },

  async fill(task: StoredTask, doc: Document): Promise<FillResult> {
    const box = doc.querySelector<HTMLElement>(X_SELECTORS.composeBox)
    if (!box) return { filled: false, missingTitle: false }
    if (!(box.textContent ?? '').trim()) setEditableText(box, task.body)
    return { filled: true, missingTitle: false }
  },

  baselineLinks(doc) {
    const out = new Set<string>()
    for (const a of doc.querySelectorAll<HTMLAnchorElement>(X_SELECTORS.statusLink)) {
      const s = parseStatus(a.getAttribute('href') ?? '')
      if (s) out.add(normalized(s.user, s.id))
    }
    return out
  },

  detectPublished(task, doc, baseline) {
    const me = currentUser(doc)
    if (!me) return null
    for (const a of doc.querySelectorAll<HTMLAnchorElement>(`${X_SELECTORS.toast} ${X_SELECTORS.statusLink}`)) {
      const s = parseStatus(a.getAttribute('href') ?? '')
      if (!s || s.user.toLowerCase() !== me.toLowerCase()) continue
      const link = normalized(s.user, s.id)
      if (!baseline.has(link) && postMatchesDraft(doc, s.id, task.body)) return link
    }
    return null
  },
}
