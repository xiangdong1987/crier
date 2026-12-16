import type { ExtToDaemon } from '@crier/protocol'
import { TRANSIENT_ERRORS, type DaemonConnection } from '../connection/client'
import type { StoredTask } from '@crier/protocol'

/** The task source refused the request (e.g. wrong status); retrying will not help. */
export class RejectedError extends Error {}

export interface TaskSource {
  listTasks(): Promise<StoredTask[]>
  markOpened(id: string): Promise<void>
  reject(id: string, reason?: string): Promise<void>
  editText(id: string, body: string, title?: string | null): Promise<void>
  reportLink(id: string, url: string): Promise<void>
}

/** TaskSource backed by the local daemon; `listTasks` returns the last snapshot. */
export function createDaemonSource(conn: Pick<DaemonConnection, 'send'>, listTasks: () => Promise<StoredTask[]>): TaskSource {
  async function call(msg: ExtToDaemon): Promise<void> {
    const r = await conn.send(msg)
    if (r.ok) return
    throw TRANSIENT_ERRORS.has(r.error) ? new Error(r.error) : new RejectedError(r.error)
  }
  return {
    listTasks,
    markOpened: (id) => call({ type: 'open', id }),
    reject: (id, reason) => call(reason === undefined ? { type: 'skip', id } : { type: 'skip', id, reason }),
    editText: (id, body, title) => call(title === undefined ? { type: 'edit', id, body } : { type: 'edit', id, body, title }),
    reportLink: (id, url) => call({ type: 'posted', id, url }),
  }
}
