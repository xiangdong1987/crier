/** Put text into a contenteditable element, firing the events frameworks listen for. */
export function setEditableText(el: HTMLElement, text: string): void {
  el.focus()
  let ok = false
  try {
    ok = typeof document.execCommand === 'function' && document.execCommand('insertText', false, text)
  } catch {
    ok = false
  }
  if (!ok || !el.textContent) {
    el.textContent = text
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
}

/** Replace all text of a contenteditable element (selecting it first, so rich editors keep their state). */
export function replaceEditableText(el: HTMLElement, text: string): void {
  el.focus()
  const sel = el.ownerDocument.getSelection()
  if (sel) {
    const range = el.ownerDocument.createRange()
    range.selectNodeContents(el)
    sel.removeAllRanges()
    sel.addRange(range)
  }
  let ok = false
  try {
    ok = typeof document.execCommand === 'function' && document.execCommand('insertText', false, text)
  } catch {
    ok = false
  }
  if (!ok || el.textContent !== text) {
    el.textContent = text
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
}

/** Build a File from base64 pieces (each piece decodes on its own). */
export function fileFromChunks(name: string, mime: string, chunks: string[]): File {
  const parts = chunks.map((c) => Uint8Array.from(atob(c), (ch) => ch.charCodeAt(0)))
  return new File(parts, name, { type: mime })
}

/** Put files into a file input as if the user picked them, firing change. */
export function setInputFiles(input: HTMLInputElement, files: File[]): void {
  const dt = new DataTransfer()
  for (const f of files) dt.items.add(f)
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

/** Put text into an input or textarea, firing input/change. */
export function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  el.focus()
  el.value = text
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

/** Fill either kind of field, only when it is still empty. */
export function fillField(el: HTMLElement, text: string): void {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (!el.value.trim()) setInputValue(el, text)
  } else if (!(el.textContent ?? '').trim()) {
    setEditableText(el, text)
  }
}

const MATCH_LEN = 40

function normText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase()
}

/** True when `text` contains the first 40 characters of the draft (whitespace-collapsed, case-insensitive). */
export function matchesDraft(draft: string, text: string): boolean {
  const needle = normText(draft).slice(0, MATCH_LEN).trim()
  return !!needle && normText(text).includes(needle)
}
