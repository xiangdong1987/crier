import { adapterFor } from '../platforms'
import { RejectedError, type TaskSource } from '../core/source'
import type { Task } from '../core/task'
import type { Bindings } from './bindings'
import type { Snapshot } from './poller'

export type Msg =
  | { type: 'tasks:get' }
  | { type: 'tasks:refresh' }
  | { type: 'task:open'; taskId: string; reopen: boolean }
  | { type: 'task:reject'; taskId: string; reason?: string }
  | { type: 'task:edit'; taskId: string; body: string; title?: string | null }
  | { type: 'task:link'; taskId: string; url: string }
  | { type: 'tab:claim' }
  | { type: 'tab:published'; url: string }
  | { type: 'token:captured'; token: string }

export interface Sender {
  tab?: { id?: number }
}

export interface HandlerDeps {
  getSource(): Promise<TaskSource | null>
  getSnapshot(): Promise<Snapshot>
  refresh(): Promise<void>
  bindings: Bindings
  saveToken(token: string): Promise<void>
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
    const source = await d.getSource()
    if (!source) return { ok: false, error: 'Not configured' }
    try {
      await fn(source)
    } catch (e) {
      return { ok: false, error: msgOf(e) }
    }
    await d.refresh()
    return { ok: true }
  }

  return async function handle(msg: Msg, sender: Sender = {}): Promise<unknown> {
    switch (msg.type) {
      case 'tasks:get': {
        const s = await d.getSnapshot()
        return { tasks: s.tasks, authError: s.authError, lastError: s.lastError }
      }
      case 'tasks:refresh':
        await d.refresh()
        return { ok: true }
      case 'task:open': {
        const task = await findTask(msg.taskId)
        if (!task) return { ok: false, error: 'Task not found' }
        const source = await d.getSource()
        if (!source) return { ok: false, error: 'Not configured' }
        if (!msg.reopen) {
          try {
            await source.markOpened(task.id)
          } catch (e) {
            return { ok: false, error: msgOf(e) }
          }
        }
        const tabId = await d.openTab(adapterFor(task.channel).buildTarget(task))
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
        const tabId = sender.tab?.id
        if (tabId === undefined) return { task: null }
        const b = await d.bindings.claimTab(tabId, d.now())
        if (!b) return { task: null }
        const task = (await findTask(b.taskId)) ?? null
        return task ? { task, deadline: b.deadline } : { task: null }
      }
      case 'tab:published': {
        const tabId = sender.tab?.id
        if (tabId === undefined) return { ok: false }
        const b = await d.bindings.claimTab(tabId, d.now())
        if (!b) return { ok: false }
        const source = await d.getSource()
        if (!source) return { ok: false }
        try {
          await source.reportLink(b.taskId, msg.url)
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
      case 'token:captured':
        await d.saveToken(msg.token)
        await d.refresh()
        return { ok: true }
    }
  }
}
