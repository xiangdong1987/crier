import type { ReplyTarget } from '../background/replyMenu'
import { X_SELECTORS } from '../platforms/x/selectors'

const STATUS_RE = /^\/([^/]+)\/status\/(\d+)/

/** The post inside an X article: its own permalink is the status link that wraps its <time> (a quoted post has its own). */
export function readPost(article: Element): ReplyTarget | null {
  const link = [...article.querySelectorAll(X_SELECTORS.statusLink)].find(
    (a) => a.querySelector('time') && a.closest('article') === article,
  )
  let m: RegExpMatchArray | null = null
  try {
    m = new URL(link?.getAttribute('href') ?? '', 'https://x.com').pathname.match(STATUS_RE)
  } catch { /* no usable link */ }
  if (!m) return null
  const textEl = [...article.querySelectorAll(X_SELECTORS.tweetText)].find((el) => el.closest('article') === article)
  const text = textEl?.textContent?.trim() ?? ''
  if (!text) return null
  return { sourceUrl: `https://x.com/${m[1]}/status/${m[2]}`, author: m[1], text: text.slice(0, 5000) }
}

/** Remembers the article under the last right-click; the returned function reads its post (null if none). */
export function trackContextTarget(doc: Document): () => ReplyTarget | null {
  let article: Element | null = null
  doc.addEventListener('contextmenu', (e) => {
    const el = e.target instanceof Element ? e.target : null
    article = el?.closest(X_SELECTORS.article) ?? null
  }, true)
  return () => (article ? readPost(article) : null)
}
