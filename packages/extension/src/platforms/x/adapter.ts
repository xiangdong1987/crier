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

/** Single-segment navigation links that are app pages, not the signed-in account's profile. */
const APP_PAGES = new Set(['home', 'explore', 'notifications', 'messages', 'i', 'compose', 'settings', 'search', 'jobs', 'communities', 'premium', 'bookmarks', 'lists', 'grok', 'chat'])

/**
 * The signed-in handle. Older layout: the profile tab's data-testid. Newer layout: the only single-segment
 * navigation link that is not an app page.
 */
function currentUser(doc: Document): string | null {
  const href = doc.querySelector(X_SELECTORS.profileLink)?.getAttribute('href')
  const old = href?.split('/').filter(Boolean)[0]
  if (old) return old
  const nav = doc.querySelector('nav, [role="navigation"]')
  if (!nav) return null
  const handles = [...nav.querySelectorAll('a[href]')]
    .map((a) => { try { return new URL(a.getAttribute('href') ?? '', 'https://x.com').pathname } catch { return '' } })
    .map((p) => /^\/([A-Za-z0-9_]{1,15})$/.exec(p)?.[1])
    .filter((h): h is string => !!h && !APP_PAGES.has(h.toLowerCase()))
  return new Set(handles.map((h) => h.toLowerCase())).size === 1 ? handles[0] : null
}

/** Post text: data-testid in the older layout, lang + dir="auto" in the newer one; only the article's own. */
function postText(article: Element): string {
  const own = [...article.querySelectorAll(`${X_SELECTORS.tweetText}, [lang][dir="auto"]`)].find((el) => el.closest(X_SELECTORS.article) === article)
  return own?.textContent ?? ''
}

/** An article's own permalink: the status link wrapping a <time>, else its first status link (nested articles skipped). */
function ownStatus(article: Element): { user: string; id: string } | null {
  const links = [...article.querySelectorAll(X_SELECTORS.statusLink)].filter((a) => a.closest(X_SELECTORS.article) === article)
  const link = links.find((a) => a.querySelector('time')) ?? links.find((a) => parseStatus(a.getAttribute('href') ?? ''))
  return link ? parseStatus(link.getAttribute('href') ?? '') : null
}

/** The rendered post with this status id, when its text starts like the draft. */
function postMatchesDraft(doc: Document, id: string, draft: string): boolean {
  for (const article of doc.querySelectorAll(X_SELECTORS.article)) {
    const ownsId = [...article.querySelectorAll(X_SELECTORS.statusLink)].some(
      (a) => parseStatus(a.getAttribute('href') ?? '')?.id === id,
    )
    if (!ownsId) continue
    if (matchesDraft(draft, postText(article))) return true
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
    // Newer layout has no "post sent" toast to read: look for a new post of ours in the page that says the draft.
    for (const article of doc.querySelectorAll(X_SELECTORS.article)) {
      const s = ownStatus(article)
      if (!s || s.user.toLowerCase() !== me.toLowerCase()) continue
      const link = normalized(s.user, s.id)
      if (!baseline.has(link) && matchesDraft(task.body, postText(article))) return link
    }
    return null
  },
}
