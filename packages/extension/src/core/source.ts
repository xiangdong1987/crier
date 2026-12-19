import type { ExtToDaemon } from '@crier/protocol'
import { TRANSIENT_ERRORS, type DaemonConnection } from '../connection/client'

/** The task source refused the request (e.g. wrong status); retrying will not help. */
export class RejectedError extends Error {}

export interface TaskSource {
  markOpened(id: string): Promise<void>
  reject(id: string, reason?: string): Promise<void>
  /** `points`: what the human asked AI polish to change, kept by the daemon for its notes. */
  editText(id: string, body: string, title?: string | null, points?: string): Promise<void>
  reportLink(id: string, url: string): Promise<void>
  /** Posted by hand, no link to report. */
  markDone(id: string): Promise<void>
}

/** TaskSource backed by the local daemon. */
export function createDaemonSource(conn: Pick<DaemonConnection, 'send'>): TaskSource {
  async function call(msg: ExtToDaemon): Promise<void> {
    const r = await conn.send(msg)
    if (r.ok) return
    throw TRANSIENT_ERRORS.has(r.error) ? new Error(r.error) : new RejectedError(r.error)
  }
  return {
    markOpened: (id) => call({ type: 'open', id }),
    reject: (id, reason) => call(reason === undefined ? { type: 'skip', id } : { type: 'skip', id, reason }),
    editText: (id, body, title, points) => call({
      type: 'edit', id, body, ...(title === undefined ? {} : { title }), ...(points ? { points } : {}),
    }),
    reportLink: (id, url) => call({ type: 'posted', id, url }),
    markDone: (id) => call({ type: 'posted', id }),
  }
}
