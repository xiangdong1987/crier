import type { StoredTask } from '@crier/protocol'

export type Channel = StoredTask['channel']

const RECENT_LIMIT = 10

const ms = (iso: string) => new Date(iso).getTime()

function sameLocalDay(iso: string, now: number): boolean {
  const a = new Date(iso)
  const b = new Date(now)
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

export function splitTasks(
  tasks: StoredTask[],
  now: number,
): { pending: StoredTask[]; opened: StoredTask[]; recent: StoredTask[] } {
  const pending = tasks.filter((t) => t.status === 'pending').sort((a, b) => ms(a.expiresAt) - ms(b.expiresAt))
  const opened = tasks.filter((t) => t.status === 'opened').sort((a, b) => ms(b.updatedAt) - ms(a.updatedAt))
  const recent = tasks
    .filter((t) => t.status !== 'pending' && t.status !== 'opened' && sameLocalDay(t.updatedAt, now))
    .sort((a, b) => ms(b.updatedAt) - ms(a.updatedAt))
    .slice(0, RECENT_LIMIT)
  return { pending, opened, recent }
}

export function todayPostedCount(tasks: StoredTask[], now: number): number {
  return tasks.filter((t) => t.status === 'posted' && sameLocalDay(t.postedAt ?? t.updatedAt, now)).length
}

export function newPendingIds(current: StoredTask[], seen: ReadonlySet<string>): string[] {
  return current.filter((t) => t.status === 'pending' && !seen.has(t.id)).map((t) => t.id)
}

export function badgeText(pendingCount: number): string {
  if (pendingCount <= 0) return ''
  return pendingCount > 99 ? '99+' : String(pendingCount)
}
