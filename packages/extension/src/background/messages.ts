import { adapterFor } from '../platforms'
import { RejectedError, type TaskSource } from '../core/source'
import type { Task } from '../core/task'
import type { DaemonConnection } from '../connection/client'
import type { Binding, Bindings } from './bindings'
import type { Snapshot } from './poller'

export type Msg =
  | { type: 'tasks:get' }
  | { type: 'tasks:refresh' }
  | { type: 'task:open'; taskId: string; reopen: boolean }
  | { type: 'task:reject'; taskId: string; reason?: string }
  | { type: 'task:edit'; taskId: string; body: string; title?: string | null }
  | { type: 'task:link'; taskId: string; url: string }
  | { type: 'tab:claim' }
  | { type: 'tab:filled'; baseline: string[] }
  | { type: 'tab:published'; url: string }
  | { type: 'conn:state' }
  | { type: 'conn:pair'; code: string }
  | { type: 'conn:unpair' }

export interface Sender {
  tab?: { id?: number }
  /** URL of the page that sent the message. */
  url?: string
}

export interface HandlerDeps {
  source: TaskSource
  conn: Pick<DaemonConnection, 'state' | 'connect' | 'pair' | 'unpair'>
  getSnapshot(): Promise<Snapshot>
  /** Make sure the daemon connection is up and the latest snapshot is stored. */
  refresh(): Promise<void>
  bindings: Bindings
  openTab(url: string): Promise<number | undefined>
  now(): number
}

type Result = { ok: true } | { ok: false; error: string }

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function createMessageHandler(d: HandlerDeps) {
  async function findTask(id: string): Promise<Task | undefined> {
    return (await d.getSnapshot()).tasks.find((t) => t.id === id)
  }

  async function withSource(fn: (s: TaskSource) => Promise<void>): Promise<Result> {
    try {
      await fn(d.source)
    } catch (e) {
      return { ok: false, error: msgOf(e) }
    }
    await d.refresh()
    return { ok: true }
  }

  /** The bound task for the sending tab, only when the sender page is on that task's platform. */
  async function boundTask(sender: Sender): Promise<{ tabId: number; binding: Binding; task: Task } | null> {
    const tabId = sender.tab?.id
    if (tabId === undefined || !sender.url) return null
    const binding = await d.bindings.claimTab(tabId, d.now())
    if (!binding) return null
    const task = await findTask(binding.taskId)
    if (!task || !adapterFor(task.channel).matches(sender.url)) return null
    return { tabId, binding, task }
  }

  return async function handle(msg: Msg, sender: Sender = {}): Promise<unknown> {
    switch (msg.type) {
      case 'tasks:get': {
        const s = await d.getSnapshot()
        return { tasks: s.tasks, state: d.conn.state() }
      }
      case 'tasks:refresh':
        await d.refresh()
        return { ok: true }
      case 'task:open': {
        const task = await findTask(msg.taskId)
        if (!task) return { ok: false, error: 'Task not found' }
        const target = adapterFor(task.channel).buildTarget(task)
        if (!target) return { ok: false, error: 'No page to open for this task' }
        if (!msg.reopen) {
          try {
            await d.source.markOpened(task.id)
          } catch (e) {
            return { ok: false, error: msgOf(e) }
          }
        }
        const tabId = await d.openTab(target)
        if (tabId !== undefined) await d.bindings.bindTab(tabId, task.id, d.now())
        await d.refresh()
        return { ok: true }
      }
      case 'task:reject':
        return withSource((s) => s.reject(msg.taskId, msg.reason))
      case 'task:edit':
        return withSource((s) => s.editText(msg.taskId, msg.body, msg.title))
      case 'task:link':
        return withSource((s) => s.reportLink(msg.taskId, msg.url))
      case 'tab:claim': {
        const bound = await boundTask(sender)
        if (!bound) return { task: null }
        const b = bound.binding
        return { task: bound.task, deadline: b.deadline, filled: !!b.filled, baseline: b.baseline ?? [] }
      }
      case 'tab:filled': {
        const bound = await boundTask(sender)
        if (!bound) return { ok: false }
        await d.bindings.markFilled(bound.tabId, sender.url ?? '', msg.baseline, d.now())
        return { ok: true }
      }
      case 'tab:published': {
        const bound = await boundTask(sender)
        if (!bound) return { ok: false }
        const tabId = bound.tabId
        try {
          await d.source.reportLink(bound.task.id, msg.url)
        } catch (e) {
          if (e instanceof RejectedError) {
            await d.bindings.unbindTab(tabId)
            return { ok: false }
          }
          return { ok: false } // transient: keep the binding so the page script can retry within the window
        }
        await d.bindings.unbindTab(tabId)
        await d.refresh()
        return { ok: true }
      }
      case 'conn:state':
        void d.conn.connect().catch(() => {})
        return { state: d.conn.state() }
      case 'conn:pair':
        return d.conn.pair(msg.code)
      case 'conn:unpair':
        await d.conn.unpair()
        return { ok: true }
    }
  }
}
