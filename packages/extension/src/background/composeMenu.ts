import { t } from '../i18n'
import { FEATURE_DRAFT_POST } from '@crier/protocol/limits'
import type { DraftDone } from '../connection/client'
import type { ToastKind } from '../content/toast'

export interface ComposeMenuDeps {
  /** The notes and screenshots in the composer under the last right-click; null when it was not a composer. Throws when the tab has no content script. */
  read(tabId: number): Promise<{ notes: string; images: string[]; skipped: number } | null>
  supports(feature: string): boolean
  draftPost(req: { id: string; notes: string; images: string[] }): Promise<{ ok: true } | { ok: false; error: string }>
  /** Put the text in that tab's composer, or on the clipboard when it cannot. */
  fill(tabId: number, text: string): Promise<true | 'copied' | false>
  toast(tabId: number, text: string, kind?: ToastKind): Promise<void>
  newId(): string
  /** Run fn after ms; returns a cancel function. */
  setTimer(fn: () => void, ms: number): () => void
}

/** Longer than the daemon's 90 s generation timeout, so a normal result always arrives first. */
const PENDING_MS = 100_000

/** Right-click "AI write this post" in X's compose box: ask the daemon to draft from the notes, then fill the box. */
export function createComposeMenu(d: ComposeMenuDeps) {
  /** Request id -> the tab that asked. A tab has at most one draft in flight. */
  const asked = new Map<string, { tabId: number; cancel: () => void }>()

  async function onClick(tabId: number): Promise<void> {
    if (!d.supports(FEATURE_DRAFT_POST)) { await d.toast(tabId, t('composeUpdate')); return }
    if ([...asked.values()].some((a) => a.tabId === tabId)) {
      await d.toast(tabId, t('composeFailed', { msg: 'already writing a post here' }))
      return
    }
    let got: Awaited<ReturnType<ComposeMenuDeps['read']>>
    try {
      got = await d.read(tabId)
    } catch {
      // No content script in that tab: it was open before Crier was installed or reloaded.
      await d.toast(tabId, t('replyReload'))
      return
    }
    if (!got) { await d.toast(tabId, t('composeNotHere')); return }
    if (!got.notes.trim() && got.images.length === 0) { await d.toast(tabId, t('composeEmpty')); return }
    const id = d.newId()
    // If the daemon dies mid-draft no draft_done ever comes; free the tab instead of blocking it forever.
    const cancel = d.setTimer(() => {
      if (!asked.delete(id)) return
      void d.toast(tabId, t('composeFailed', { msg: 'no answer from the local AI' })).catch(() => {})
    }, PENDING_MS)
    asked.set(id, { tabId, cancel })
    const r = await d.draftPost({ id, notes: got.notes, images: got.images }).catch((e: unknown) => ({ ok: false as const, error: String(e) }))
    if (!r.ok) {
      cancel()
      asked.delete(id)
      await d.toast(tabId, t('composeFailed', { msg: r.error }))
      return
    }
    // Spins until onDone replaces it with the outcome.
    await d.toast(tabId, t('composeDrafting') + (got.skipped ? t('composeSkipped', { n: got.skipped }) : ''), 'busy')
  }

  async function onDone(m: DraftDone): Promise<void> {
    const pending = asked.get(m.id)
    if (!pending) return
    pending.cancel()
    asked.delete(m.id)
    const { tabId } = pending
    if (!m.ok || !m.body) { await d.toast(tabId, t('composeFailed', { msg: m.error ?? 'unknown error' })); return }
    const filled = await d.fill(tabId, m.body).catch(() => false as const)
    if (filled === true) await d.toast(tabId, t('filled'), 'ok')
    else if (filled === 'copied') await d.toast(tabId, t('copied'), 'ok')
    else await d.toast(tabId, t('composeFailed', { msg: 'could not fill or copy the post' }))
  }

  return { onClick, onDone }
}
