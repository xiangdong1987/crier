import { t } from '../i18n'
import type { DraftDone } from '../connection/client'

export interface ReplyTarget { sourceUrl: string; author: string; text: string }

export interface ReplyMenuDeps {
  /** The post under the last right-click in that tab, from its content script; null when there is none. */
  getTarget(tabId: number): Promise<ReplyTarget | null>
  /** Show a message in that tab; implementations fall back to a system notification when the tab cannot show it. */
  toast(tabId: number, text: string): Promise<void>
  draftReply(req: ReplyTarget & { id: string }): Promise<{ ok: true } | { ok: false; error: string }>
  openTask(taskId: string): Promise<{ ok: true } | { ok: false; error: string }>
  /** Fill the reply box in that tab when it is still the post's own page; false when it is not (or it failed). */
  fillHere(tabId: number, sourceUrl: string, body: string): Promise<boolean>
  /** Mark a task opened (the human has it in front of them). */
  markOpened(taskId: string): Promise<void>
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
    await d.toast(tabId, t('replyDrafting'))
  }

  async function onDone(m: DraftDone): Promise<void> {
    const from = asked.get(m.id)
    asked.delete(m.id)
    if (m.ok && m.taskId && from && m.body && await d.fillHere(from.tabId, from.sourceUrl, m.body).catch(() => false)) {
      await d.markOpened(m.taskId).catch(() => {})
      await d.toast(from.tabId, t('filled'))
      return
    }
    const r = m.ok && m.taskId ? await d.openTask(m.taskId) : { ok: false as const, error: m.error ?? 'unknown error' }
    if (!r.ok && from) await d.toast(from.tabId, t('replyFailed', { msg: r.error }))
  }

  return { onClick, onDone }
}
