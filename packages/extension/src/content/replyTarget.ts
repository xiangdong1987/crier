import type { ReplyTarget } from '../background/replyMenu'
import { X_SELECTORS } from '../platforms/x/selectors'

const STATUS_RE = /^\/([^/]+)\/status\/(\d+)/
/** Post text: the older layout marks it with data-testid, the newer one only with lang + dir="auto". */
const TEXT_SELECTOR = `${X_SELECTORS.tweetText}, [lang][dir="auto"]`

function statusOf(a: Element): RegExpMatchArray | null {
  try {
    return new URL(a.getAttribute('href') ?? '', 'https://x.com').pathname.match(STATUS_RE)
  } catch {
    return null
  }
}

/**
 * The post inside an X article. Its own permalink is the timestamp link: the one wrapping a <time>
 * (older layout), else the first status link (newer layout). Elements of a nested (quoted) article are skipped.
 */
export function readPost(article: Element): ReplyTarget | null {
  const own = (el: Element) => el.closest(X_SELECTORS.article) === article
  const links = [...article.querySelectorAll('a[href]')].filter((a) => own(a) && statusOf(a))
  const link = links.find((a) => a.querySelector('time')) ?? links[0]
  const m = link ? statusOf(link) : null
  if (!m) return null
  // A post X translated for the reader has no lang: fall back to dir="auto" text that is not a link (the name is).
  const textEl = [...article.querySelectorAll(TEXT_SELECTOR)].find(own)
    ?? [...article.querySelectorAll('[dir="auto"]')].find((el) => own(el) && !el.closest('a[href]') && el.textContent?.trim())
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

/**
 * On a post's own page, fill its inline reply box (the textarea in the post's article) when it is empty.
 * Returns false when this page is not that post or there is no empty reply box, so the caller opens a new tab.
 */
export function fillReplyHere(doc: Document, pageUrl: string, sourceUrl: string, text: string): boolean {
  const id = (u: string) => { try { return new URL(u).pathname.match(STATUS_RE)?.[2] ?? null } catch { return null } }
  const want = id(sourceUrl)
  if (!want || id(pageUrl) !== want) return false
  const article = [...doc.querySelectorAll(X_SELECTORS.article)].find((a) => {
    const own = [...a.querySelectorAll('a[href]')].find((l) => l.closest(X_SELECTORS.article) === a && statusOf(l))
    return own && statusOf(own)?.[2] === want && a.querySelector('textarea')
  })
  const box = article?.querySelector('textarea')
  if (!box || box.value.trim()) return false
  box.focus()
  // React tracks the value through the prototype setter; assigning .value directly would be ignored.
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(box, text)
  box.dispatchEvent(new Event('input', { bubbles: true }))
  return true
}
