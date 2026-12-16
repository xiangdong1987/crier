export type Channel = 'x' | 'reddit' | 'xiaohongshu' | 'v2ex' | 'hn' | (string & {})
export type TaskStatus = 'pending' | 'opened' | 'not_found' // only statuses the extension cares about

export interface Task {
  id: string
  kind: 'reply' | 'original'
  channel: Channel
  body: string
  title: string | null
  community: string | null
  sourceUrl: string | null
  sourceSummary: string | null
  status: TaskStatus
  expiresAt: string
  openedAt: string | null
  channelEnabled: boolean
  dashboardUrl: string | null
}

export function splitTasks(tasks: Task[]): { pending: Task[]; awaitingLink: Task[] } {
  const pending: Task[] = []
  const awaitingLink: Task[] = []
  for (const t of tasks) {
    if (t.status === 'pending') pending.push(t)
    else awaitingLink.push(t)
  }
  return { pending, awaitingLink }
}

export function newPendingIds(current: Task[], seen: ReadonlySet<string>): string[] {
  return current.filter((t) => t.status === 'pending' && !seen.has(t.id)).map((t) => t.id)
}

export function badgeText(pendingCount: number, authError: boolean): string {
  if (authError) return '!'
  if (pendingCount <= 0) return ''
  return pendingCount > 99 ? '99+' : String(pendingCount)
}
