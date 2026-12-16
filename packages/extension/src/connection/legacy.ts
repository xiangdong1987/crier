import type { StoredTask } from '@crier/protocol'
import type { Task } from '../core/task'

/**
 * Temporary: maps daemon tasks to the v1 shape the side panel, bindings and runner still use.
 * Only pending/opened tasks are kept. Removed when the extension switches to StoredTask.
 */
export function toLegacyTasks(tasks: StoredTask[]): Task[] {
  return tasks
    .filter((t) => t.status === 'pending' || t.status === 'opened')
    .map((t) => ({
      id: t.id,
      kind: t.kind,
      channel: t.channel,
      body: t.body,
      title: t.title,
      community: t.community,
      sourceUrl: t.sourceUrl,
      sourceSummary: t.sourceSummary,
      status: t.status as 'pending' | 'opened',
      expiresAt: t.expiresAt,
      openedAt: t.status === 'opened' ? t.updatedAt : null,
      channelEnabled: true,
      dashboardUrl: null,
    }))
}
