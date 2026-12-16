import { AuthError, type TaskSource } from '../core/source'
import { t as tr } from '../i18n'
import { badgeText, newPendingIds, type Task } from '../core/task'

export const SEEN_LIMIT = 500

export interface Snapshot {
  tasks: Task[]
  authError: boolean
  lastError?: string
}

export interface PollStore {
  getSeen(): Promise<string[]>
  setSeen(ids: string[]): Promise<void>
  getSnapshot(): Promise<Snapshot>
  setSnapshot(s: Snapshot): Promise<void>
  clearToken(): Promise<void>
}

export interface Notice {
  title: string
  message: string
  taskId?: string
}

export async function pollOnce(
  source: TaskSource,
  store: PollStore,
  notify: (n: Notice) => void | Promise<void>,
  setBadge: (text: string) => void | Promise<void>,
  _now: number = Date.now(),
): Promise<void> {
  try {
    const tasks = await source.listTasks()
    const seen = await store.getSeen()
    const fresh = newPendingIds(tasks, new Set(seen))
    const pending = tasks.filter((t) => t.status === 'pending').length
    await store.setSnapshot({ tasks, authError: false })
    await setBadge(badgeText(pending, false))
    if (fresh.length) await store.setSeen([...seen, ...fresh].slice(-SEEN_LIMIT))
    if (fresh.length === 1) {
      const t = tasks.find((x) => x.id === fresh[0])!
      await notify({ title: tr('notifyOneTitle'), message: `${t.channel}: ${t.body.slice(0, 80)}`, taskId: t.id })
    } else if (fresh.length > 1) {
      await notify({ title: tr('notifyManyTitle'), message: tr('notifyMany', { n: fresh.length }) })
    }
  } catch (e) {
    if (e instanceof AuthError) {
      await store.clearToken()
      await store.setSnapshot({ tasks: [], authError: true })
      await setBadge(badgeText(0, true))
      return
    }
    await store.setSnapshot({ ...(await store.getSnapshot()), lastError: e instanceof Error ? e.message : String(e) })
  }
}
