import { z } from 'zod'
import { StoredTaskSchema, bodyField, titleField, httpUrl, TASK_STATUSES, type StoredTask, type TaskStatus } from './task'

export type ExtToDaemon =
  | { type: 'hello'; key: string }
  | { type: 'pair'; code: string; extensionId: string }
  | { type: 'open'; id: string }
  | { type: 'skip'; id: string; reason?: string }
  | { type: 'edit'; id: string; body: string; title?: string | null }
  | { type: 'posted'; id: string; url: string }

export type DaemonToExt =
  | { type: 'paired'; key: string }
  | { type: 'welcome'; protocolVersion: number }
  | { type: 'snapshot'; tasks: StoredTask[] }
  | { type: 'ping' }
  /** `status` is the task's current status when an action was refused because of it. */
  | { type: 'error'; code: 'bad_key' | 'bad_code' | 'bad_request'; message: string; status?: TaskStatus }
  | { type: 'ack'; id: string; status: TaskStatus }

export const ExtToDaemonSchema: z.ZodType<ExtToDaemon> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), key: z.string() }),
  z.object({ type: z.literal('pair'), code: z.string(), extensionId: z.string() }),
  z.object({ type: z.literal('open'), id: z.string() }),
  z.object({ type: z.literal('skip'), id: z.string(), reason: z.string().max(2000).optional() }),
  z.object({ type: z.literal('edit'), id: z.string(), body: bodyField, title: titleField.nullable().optional() }),
  z.object({ type: z.literal('posted'), id: z.string(), url: httpUrl }),
])

export const DaemonToExtSchema: z.ZodType<DaemonToExt> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('paired'), key: z.string() }),
  z.object({ type: z.literal('welcome'), protocolVersion: z.number() }),
  z.object({ type: z.literal('snapshot'), tasks: z.array(StoredTaskSchema) }),
  z.object({ type: z.literal('ping') }),
  z.object({ type: z.literal('error'), code: z.enum(['bad_key', 'bad_code', 'bad_request']), message: z.string(), status: z.enum(TASK_STATUSES).optional() }),
  z.object({ type: z.literal('ack'), id: z.string(), status: z.enum(TASK_STATUSES) }),
])
