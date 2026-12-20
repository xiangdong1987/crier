import { t } from '../i18n'
import type { DraftDone } from '../connection/client'
import type { ToastKind } from '../content/toast'

export interface ReplyTarget {
  sourceUrl: string; author: string; text: string
  /** X's "Translated from …" label when it showed the reader a translation. */
  translatedFrom?: string
  /** The counts X shows under the post, when read for an analysis. */
  stats?: string
}

export interface ReplyMenuDeps {
  /** The post under the last right-click in that tab, from its content script; null when there is none. */
  getTarget(tabId: number): Promise<ReplyTarget | null>
  /** Show a message in that tab; implementations fall back to a system notification when the tab cannot show it. */
  toast(tabId: number, text: string, kind?: ToastKind): Promise<void>
  draftReply(req: ReplyTarget & { id: string }): Promise<{ ok: true } | { ok: false; error: string }>
  openTask(taskId: string): Promise<{ ok: true } | { ok: false; error: string }>
  /**
   * Fill the reply box in that tab when it is still the post's own page. Returns the post links on the page
   * right after (the baseline for spotting the new reply), or null when it was not filled.
   */
  fillHere(tabId: number, sourceUrl: string, body: string): Promise<string[] | null>
  /** Mark the task opened, bind the tab to it as filled, and have the page watch for the posted reply. */
  adoptTab(tabId: number, taskId: string, sourceUrl: string, baseline: string[]): Promise<void>
  newId(): string
}

/** Right-click "AI reply": ask the daemon to draft, then open the resulting task like the side panel would. */
export function createReplyMenu(d: ReplyMenuDeps) {
  /** Request id -> where the human right-clicked: failures are shown there, and a reply to that page's own post is filled there. */
  const asked = new Map<string, { tabId: number; sourceUrl: string }>()

  async function onClick(tabId: number): Promise<void> {
    let target: ReplyTarget | null
    try {
      target = await d.getTarget(tabId)
    } catch {
      // No content script in that tab: it was open before Crier was installed or reloaded.
      await d.toast(tabId, t('replyReload'))
      return
    }
    if (!target) { await d.toast(tabId, t('replyNoPost')); return }
    const id = d.newId()
    const r = await d.draftReply({ id, ...target })
    if (!r.ok) { await d.toast(tabId, t('replyFailed', { msg: r.error })); return }
    asked.set(id, { tabId, sourceUrl: target.sourceUrl })
    // Spins until onDone replaces it with the outcome.
    await d.toast(tabId, t('replyDrafting'), 'busy')
  }

  async function onDone(m: DraftDone): Promise<void> {
    const from = asked.get(m.id)
    // Not ours: a compose draft (no task), or someone else's. A task from before a worker restart is still opened.
    if (!from && !m.taskId) return
    asked.delete(m.id)
    const baseline = m.ok && m.taskId && from && m.body ? await d.fillHere(from.tabId, from.sourceUrl, m.body).catch(() => null) : null
    if (baseline && m.taskId && from) {
      await d.adoptTab(from.tabId, m.taskId, from.sourceUrl, baseline).catch(() => {})
      await d.toast(from.tabId, t('filled'), 'ok')
      return
    }
    const r = m.ok && m.taskId ? await d.openTask(m.taskId) : { ok: false as const, error: m.error ?? 'unknown error' }
    if (from) await (r.ok ? d.toast(from.tabId, t('replyOpened'), 'ok') : d.toast(from.tabId, t('replyFailed', { msg: r.error })))
  }

  return { onClick, onDone }
}
