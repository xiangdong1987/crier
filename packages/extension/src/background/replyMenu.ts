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
  newId(): string
}

/** Right-click "AI reply": ask the daemon to draft, then open the resulting task like the side panel would. */
export function createReplyMenu(d: ReplyMenuDeps) {
  /** Request id -> tab that asked, so a failure is shown where the human right-clicked. */
  const asked = new Map<string, number>()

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
    asked.set(id, tabId)
    await d.toast(tabId, t('replyDrafting'))
  }

  async function onDone(m: DraftDone): Promise<void> {
    const tabId = asked.get(m.id)
    asked.delete(m.id)
    const r = m.ok && m.taskId ? await d.openTask(m.taskId) : { ok: false as const, error: m.error ?? 'unknown error' }
    if (!r.ok && tabId !== undefined) await d.toast(tabId, t('replyFailed', { msg: r.error }))
  }

  return { onClick, onDone }
}
