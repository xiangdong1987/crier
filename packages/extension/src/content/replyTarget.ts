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
export function readPost(article: Element, withStats = false): ReplyTarget | null {
  const own = (el: Element) => el.closest(X_SELECTORS.article) === article
  const links = [...article.querySelectorAll('a[href]')].filter((a) => own(a) && statusOf(a))
  const link = links.find((a) => a.querySelector('time')) ?? links[0]
  const m = link ? statusOf(link) : null
  if (!m) return null
  const marked = [...article.querySelectorAll(TEXT_SELECTOR)].find(own)
  // A post X translated for the reader has no lang: fall back to dir="auto" text that is not a link (the name is).
  const textEl = marked
    ?? [...article.querySelectorAll('[dir="auto"]')].find((el) => own(el) && !el.closest('a[href]') && el.textContent?.trim())
  const text = textEl?.textContent?.trim() ?? ''
  if (!textEl || !text) return null
  const post: ReplyTarget = { sourceUrl: `https://x.com/${m[1]}/status/${m[2]}`, author: m[1], text: text.slice(0, 5000) }
  const label = marked ? undefined : translatedLabel(article, textEl)
  if (label) post.translatedFrom = label
  const stats = withStats ? readStats(article) : undefined
  if (stats) post.stats = stats
  return post
}

/**
 * X's "Translated from …" label above a post it translated for the reader: the text beside the
 * "Show original" button, a plain button (no aria-label or test id) that comes before the post text.
 */
function translatedLabel(article: Element, body: Element): string | undefined {
  for (const b of article.querySelectorAll('button')) {
    if (b.closest(X_SELECTORS.article) !== article || b.closest('a[href]')) continue
    if (b.hasAttribute('aria-label') || b.hasAttribute('data-testid')) continue
    if (!(b.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING)) continue
    const label = [...(b.parentElement?.children ?? [])]
      .filter((c) => c !== b && c.tagName === 'SPAN').map((c) => c.textContent?.trim() ?? '').filter(Boolean).join(' ')
    if (label) return label.slice(0, 100)
  }
  return undefined
}

/** The counts X shows under a post, from its action bar's label (e.g. "479 replies, 1801 reposts, 14143 likes"). */
function readStats(article: Element): string | undefined {
  const bar = [...article.querySelectorAll('[role="group"][aria-label]')]
    .find((g) => g.closest(X_SELECTORS.article) === article && /\d/.test(g.getAttribute('aria-label') ?? ''))
  return bar?.getAttribute('aria-label')?.trim().slice(0, 500) || undefined
}

/**
 * Remembers the article under the last right-click; the returned function reads its post (null if none),
 * with the counts X shows when `withStats`.
 */
export function trackContextTarget(doc: Document): (withStats?: boolean) => ReplyTarget | null {
  let article: Element | null = null
  doc.addEventListener('contextmenu', (e) => {
    const el = e.target instanceof Element ? e.target : null
    article = el?.closest(X_SELECTORS.article) ?? null
  }, true)
  return (withStats = false) => (article ? readPost(article, withStats) : null)
}

/** On a post's page, the top-level post with that id and its counts; null until X has rendered it. */
export function readStatusPost(doc: Document, statusId: string): ReplyTarget | null {
  for (const a of doc.querySelectorAll(X_SELECTORS.article)) {
    if (a.parentElement?.closest(X_SELECTORS.article)) continue
    const post = readPost(a, true)
    if (post && post.sourceUrl.endsWith(`/status/${statusId}`)) return post
  }
  return null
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
