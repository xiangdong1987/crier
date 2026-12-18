import { POST_IMAGE_MAX_B64 } from '@crier/protocol/limits'
import { X_SELECTORS } from '../platforms/x/selectors'

export interface Composer { box: HTMLElement; root: Element }

const EDITABLE = 'textarea, [contenteditable="true"]'
const MAX_ROOT_HOPS = 8
const MAX_IMAGES = 4

/**
 * The compose box (home or dialog) an element belongs to. The root is the nearest ancestor, at most 8 levels up,
 * that holds the media button's file input; a root with several editors is a page-wide container (e.g. the search
 * box's), not a composer. Inline reply boxes (inside an article) and DM boxes are not composers.
 */
export function findComposer(target: Element | null, loc: Location): Composer | null {
  if (!target || target instanceof HTMLInputElement) return null
  if (loc.pathname.startsWith('/messages') || loc.pathname.startsWith('/i/chat')) return null
  const box = target.closest<HTMLElement>(EDITABLE)
  if (!box || box.closest(X_SELECTORS.article)) return null
  let root: Element | null = box.parentElement
  for (let i = 0; root && i < MAX_ROOT_HOPS; i++, root = root.parentElement) {
    if (root.querySelector('input[type="file"]')) {
      return root.querySelectorAll(EDITABLE).length === 1 ? { box, root } : null
    }
  }
  return null
}

/** The box's text and the attachment previews (only `li[data-media-tile]` images; timeline media never counts). */
export function readComposer(c: Composer): { notes: string; imageUrls: string[] } {
  const notes = (c.box instanceof HTMLTextAreaElement ? c.box.value : c.box.innerText ?? c.box.textContent ?? '').trim()
  const urls: string[] = []
  for (const img of c.root.querySelectorAll('li[data-media-tile] img')) {
    const src = img.getAttribute('src') ?? ''
    if ((src.startsWith('blob:') || src.includes('pbs.twimg.com/media')) && !urls.includes(src)) urls.push(src)
  }
  return { notes, imageUrls: urls.slice(0, MAX_IMAGES) }
}

/** First base64 that fits: quality steps at the full side, then smaller sides (×0.8, never below 600 px) at quality 0.4. */
export async function fitImage(
  naturalMaxSide: number,
  encode: (maxSide: number, quality: number) => Promise<string>,
  maxB64: number = POST_IMAGE_MAX_B64,
): Promise<string | null> {
  let side = Math.min(1568, naturalMaxSide)
  for (const q of [0.85, 0.7, 0.55, 0.4]) {
    const b64 = await encode(side, q)
    if (b64.length <= maxB64) return b64
  }
  for (side = Math.round(side * 0.8); side >= 600; side = Math.round(side * 0.8)) {
    const b64 = await encode(side, 0.4)
    if (b64.length <= maxB64) return b64
  }
  return null
}

/** True while the box still holds exactly the notes that were read (trimmed), so a finished post may replace them. */
export function boxStillHasNotes(box: HTMLElement, notes: string): boolean {
  const now = box instanceof HTMLTextAreaElement ? box.value : box.innerText ?? box.textContent ?? ''
  return now.trim() === notes.trim()
}

/** Puts text into the box the way typing would, so X's editor notices. False when the box is gone or refused the text. */
export function fillComposer(box: HTMLElement, text: string): boolean {
  if (!box.isConnected) return false
  box.focus()
  if (box instanceof HTMLTextAreaElement) {
    // execCommand keeps the browser's undo history; it is missing (jsdom) or may refuse, so check the result.
    box.select()
    try { box.ownerDocument.execCommand?.('insertText', false, text) } catch { /* fall through to the setter */ }
    if (box.value !== text) {
      // React tracks the value through the prototype setter; assigning .value directly would be ignored.
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(box, text)
      box.dispatchEvent(new Event('input', { bubbles: true }))
    }
    return true
  }
  const sel = box.ownerDocument.getSelection()
  const range = box.ownerDocument.createRange()
  range.selectNodeContents(box)
  sel?.removeAllRanges()
  sel?.addRange(range)
  box.ownerDocument.execCommand?.('insertText', false, text)
  return (box.innerText ?? box.textContent ?? '').startsWith(text.slice(0, 20))
}

/** Remembers the composer under the last right-click; the returned function gives it back while it is still on the page. */
export function trackComposeTarget(doc: Document): () => Composer | null {
  let found: Composer | null = null
  doc.addEventListener('contextmenu', (e) => {
    found = findComposer(e.target instanceof Element ? e.target : null, doc.location)
  }, true)
  return () => (found?.box.isConnected ? found : null)
}

/** Puts files into the composer's media input the way picking them would, so X shows the attachment previews. */
export function attachFiles(
  root: Element,
  files: File[],
  makeList: (files: File[]) => FileList = (fs) => {
    const dt = new DataTransfer()
    for (const f of fs) dt.items.add(f)
    return dt.files
  },
): boolean {
  const input = root.querySelector<HTMLInputElement>('input[type="file"]')
  if (!input || files.length === 0) return false
  try {
    input.files = makeList(files)
  } catch {
    return false
  }
  input.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}

const DIALOG_GRACE_MS = 3000

/**
 * Waits for the compose page's box. The dialog's box wins; a box outside any dialog (the home box behind it) is
 * accepted only after a short grace period, so it is not picked just because it renders first. Null on timeout.
 */
export function waitForComposer(doc: Document, timeoutMs: number): Promise<Composer | null> {
  const look = (scopes: ParentNode[]): Composer | null => {
    for (const scope of scopes) {
      for (const t of scope.querySelectorAll('textarea')) {
        const c = findComposer(t, doc.location)
        if (c) return c
      }
    }
    return null
  }
  return new Promise((resolve) => {
    let waited = 0
    const tick = () => {
      const c = look([...doc.querySelectorAll('[role="dialog"]')]) ?? (waited >= DIALOG_GRACE_MS ? look([doc]) : null)
      if (c) { resolve(c); return }
      if (waited >= timeoutMs) { resolve(null); return }
      waited += 250
      setTimeout(tick, 250)
    }
    tick()
  })
}
