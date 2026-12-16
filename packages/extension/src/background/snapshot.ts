import { t as tr } from '../i18n'
import type { StoredTask } from '@crier/protocol'
import { badgeText, newPendingIds } from '../core/task'

export const SEEN_LIMIT = 500

export interface Snapshot {
  tasks: StoredTask[]
}

export interface SnapshotStore {
  getSeen(): Promise<string[]>
  setSeen(ids: string[]): Promise<void>
  setSnapshot(s: Snapshot): Promise<void>
}

export interface Notice {
  title: string
  message: string
  taskId?: string
}

/** Store a snapshot pushed by the daemon, update the badge, and notify once per newly seen pending task. */
export async function applySnapshot(
  tasks: StoredTask[],
  store: SnapshotStore,
  notify: (n: Notice) => void | Promise<void>,
  setBadge: (text: string) => void | Promise<void>,
): Promise<void> {
  const seen = await store.getSeen()
  const fresh = newPendingIds(tasks, new Set(seen))
  const pending = tasks.filter((t) => t.status === 'pending').length
  await store.setSnapshot({ tasks })
  await setBadge(badgeText(pending))
  if (fresh.length) await store.setSeen([...seen, ...fresh].slice(-SEEN_LIMIT))
  if (fresh.length === 1) {
    const t = tasks.find((x) => x.id === fresh[0])!
    await notify({ title: tr('notifyOneTitle'), message: `${t.channel}: ${t.body.slice(0, 80)}`, taskId: t.id })
  } else if (fresh.length > 1) {
    await notify({ title: tr('notifyManyTitle'), message: tr('notifyMany', { n: fresh.length }) })
  }
}
