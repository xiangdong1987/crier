// Runs in X's own (MAIN) world: no imports from the protocol or zod, no extension APIs. Keep it tiny.

export interface AttachImage { name: string; type: string; data: string }

export const MAX_ATTACH_IMAGES = 4
const TILE = 'li[data-media-tile]'

/** The composer's root: the nearest ancestor (at most 8 up) of the dialog's textarea (else a non-article one) holding a file input. */
export function findAttachRoot(doc: Document): Element | null {
  const area =
    doc.querySelector<HTMLElement>('[role="dialog"] textarea') ??
    [...doc.querySelectorAll<HTMLElement>('textarea')].find((t) => !t.closest('article')) ??
    null
  let root: Element | null = area?.parentElement ?? null
  for (let i = 0; root && i < 8; i++, root = root.parentElement) {
    if (root.querySelector('input[type="file"]')) return root
  }
  return null
}

/** Puts files into the root's media input the way picking them would, so X shows the attachment previews. */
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

/** Resolves true once the root shows `target` attachment tiles, false after timeoutMs. */
export function waitForTiles(root: Element, target: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let waited = 0
    const tick = () => {
      if (root.querySelectorAll(TILE).length >= target) return resolve(true)
      if (waited >= timeoutMs) return resolve(false)
      waited += 100
      setTimeout(tick, 100)
    }
    tick()
  })
}

/** The images of a `crier:attach` message when well formed (1..4 entries of strings), else null. */
export function parseAttach(data: unknown): { id: string; images: AttachImage[] } | null {
  const d = data as { type?: unknown; id?: unknown; images?: unknown } | null
  if (!d || d.type !== 'crier:attach' || typeof d.id !== 'string' || !Array.isArray(d.images)) return null
  if (d.images.length < 1 || d.images.length > MAX_ATTACH_IMAGES) return null
  for (const i of d.images) {
    if (!i || typeof i.name !== 'string' || typeof i.type !== 'string' || typeof i.data !== 'string') return null
  }
  return { id: d.id, images: d.images as AttachImage[] }
}

export async function runAttach(
  doc: Document,
  images: AttachImage[],
  opts: { makeList?: (files: File[]) => FileList; timeoutMs?: number } = {},
): Promise<boolean> {
  const root = findAttachRoot(doc)
  if (!root) return false
  try {
    const files = images.map((i) => new File([Uint8Array.from(atob(i.data), (c) => c.charCodeAt(0))], i.name, { type: i.type }))
    const before = root.querySelectorAll(TILE).length
    if (!attachFiles(root, files, opts.makeList)) return false
    return await waitForTiles(root, before + files.length, opts.timeoutMs ?? 5000)
  } catch {
    return false
  }
}
