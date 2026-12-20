import { FEATURE_MARK_DONE } from '@crier/protocol/limits'
import { adapterFor } from '../platforms'
import { RejectedError, type TaskSource } from '../core/source'
import type { StoredTask } from '@crier/protocol'
import type { DaemonConnection } from '../connection/client'
import type { Binding, Bindings } from './bindings'
import type { Snapshot } from './snapshot'
import type { createPanelCompose } from './panelCompose'
import type { createAnalyzer } from './analyzer'

export type Msg =
  | { type: 'tasks:get' }
  | { type: 'tasks:refresh' }
  | { type: 'task:open'; taskId: string }
  | { type: 'task:reject'; taskId: string; reason?: string }
  | { type: 'task:edit'; taskId: string; body: string; title?: string | null; points?: string }
  | { type: 'task:link'; taskId: string; url: string }
  | { type: 'task:done'; taskId: string }
  | { type: 'tab:claim' }
  | { type: 'tab:filled'; baseline: string[] }
  | { type: 'tab:published'; url: string }
  /** Content script asks for image `index` of its tab's task (Xiaohongshu upload). */
  | { type: 'tab:image'; index: number }
  | { type: 'conn:state' }
  | { type: 'conn:pair'; code: string }
  | { type: 'conn:unpair' }
  /** Side panel: draft an X post with the local AI from notes and screenshots (base64 JPEG). */
  | { type: 'compose:draft'; notes: string; images: string[] }
  /** Side panel: open X's composer and fill it with this post. */
  | { type: 'compose:open'; text: string; images: { name: string; type: string; data: string }[] }
  /** Side panel: take apart the X post at this link into the notes folder. */
  | { type: 'analyze:link'; url: string }

export interface Sender {
  tab?: { id?: number }
  /** URL of the page that sent the message. */
  url?: string
}

export interface HandlerDeps {
  source: TaskSource
  conn: Pick<DaemonConnection, 'state' | 'lastError' | 'supports' | 'connect' | 'pair' | 'unpair' | 'fetchImage'>
  getSnapshot(): Promise<Snapshot>
  /** Make sure the daemon connection is up and the latest snapshot is stored. */
  refresh(): Promise<void>
  bindings: Bindings
  openTab(url: string): Promise<number | undefined>
  now(): number
  /** Origin of the extension's own pages, e.g. `chrome-extension://<id>/`. */
  extensionOrigin: string
  compose: Pick<ReturnType<typeof createPanelCompose>, 'draft' | 'open'>
  analyze: Pick<ReturnType<typeof createAnalyzer>, 'fromLink'>
  /** Replace `from` with `to` in that tab's reply box if it still holds exactly `from`; true when replaced. */
  refill(tabId: number, from: string, to: string): Promise<boolean>
}

type Result = { ok: true } | { ok: false; error: string }

const EXTENSION_PAGE_ONLY = new Set<Msg['type']>([
  'tasks:get', 'tasks:refresh', 'task:open', 'task:reject', 'task:edit', 'task:link', 'task:done', 'conn:pair', 'conn:unpair',
  'compose:draft', 'compose:open', 'analyze:link',
])

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

function isHttpUrl(u: string): boolean {
  try {
    return /^https?:$/.test(new URL(u).protocol)
  } catch {
    return false
  }
}

export function createMessageHandler(d: HandlerDeps) {
  async function findTask(id: string): Promise<StoredTask | undefined> {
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

  /**
   * The bound task for the sending tab: it must still be in the snapshot and still `opened`
   * (otherwise the binding is dropped), and the sender page must be on that task's platform.
   */
  async function boundTask(sender: Sender): Promise<{ tabId: number; binding: Binding; task: StoredTask } | null> {
    const tabId = sender.tab?.id
    if (tabId === undefined || !sender.url) return null
    const binding = await d.bindings.claimTab(tabId, d.now())
    if (!binding) return null
    const task = await findTask(binding.taskId)
    if (!task || task.status !== 'opened') {
      await d.bindings.unbindTab(tabId)
      return null
    }
    if (!adapterFor(task.channel).matches(sender.url)) return null
    return { tabId, binding, task }
  }

  /** Mark a task opened (if it is not yet), open its compose page and bind the tab to it. */
  async function openTask(taskId: string): Promise<Result> {
    const task = await findTask(taskId)
    if (!task) return { ok: false, error: 'Task not found' }
    const target = adapterFor(task.channel).buildTarget(task)
    if (!target) return { ok: false, error: 'No page to open for this task' }
    // The task's own status decides: a pending task must be marked opened first, an opened one is just reopened.
    if (task.status !== 'opened') {
      try {
        await d.source.markOpened(task.id)
      } catch (e) {
        return { ok: false, error: msgOf(e) }
      }
    }
    // Wait for the snapshot that shows the task as opened, so an early tab:claim does not see a stale status.
    await d.refresh()
    const tabId = await d.openTab(target)
    if (tabId !== undefined) await d.bindings.bindTab(tabId, task.id, d.now())
    await d.refresh()
    return { ok: true }
  }

  return Object.assign(async function handle(msg: Msg, sender: Sender = {}): Promise<unknown> {
    // Only the extension's own pages (side panel, options) may drive the daemon; content scripts may not.
    if (EXTENSION_PAGE_ONLY.has(msg.type) && !(sender.url ?? '').startsWith(d.extensionOrigin)) return { ok: false, error: 'Not allowed from a page' }
    switch (msg.type) {
      case 'tasks:get': {
        const s = await d.getSnapshot()
        return { tasks: s.tasks, state: d.conn.state(), lastError: d.conn.lastError() }
      }
      case 'tasks:refresh':
        await d.refresh()
        return { ok: true }
      case 'task:open':
        return openTask(msg.taskId)
      case 'task:reject':
        return withSource((s) => s.reject(msg.taskId, msg.reason))
      case 'task:edit': {
        const before = await findTask(msg.taskId)
        const r = await withSource((s) => msg.points
          ? s.editText(msg.taskId, msg.body, msg.title, msg.points)
          : s.editText(msg.taskId, msg.body, msg.title))
        // An opened task's page may still show the old draft: swap it in place, unless the human changed the box.
        if (r.ok && before?.status === 'opened' && before.body !== msg.body) {
          for (const tabId of await d.bindings.tabsFor(msg.taskId, d.now())) {
            await d.refill(tabId, before.body, msg.body).catch(() => false)
          }
        }
        return r
      }
      case 'task:link': {
        const task = await findTask(msg.taskId)
        if (!task || task.status !== 'opened') return { ok: false, error: 'Only an opened task can take a link' }
        if (!isHttpUrl(msg.url)) return { ok: false, error: 'The link must start with http:// or https://' }
        return withSource((s) => s.reportLink(msg.taskId, msg.url))
      }
      case 'task:done': {
        const task = await findTask(msg.taskId)
        if (!task || task.status !== 'opened') return { ok: false, error: 'Only an opened task can be marked done' }
        if (d.conn.state() === 'connected' && !d.conn.supports(FEATURE_MARK_DONE)) return { ok: false, error: 'update' }
        return withSource((s) => s.markDone(msg.taskId))
      }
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
      case 'tab:image': {
        const bound = await boundTask(sender)
        if (!bound) return { ok: false, error: 'No task for this tab' }
        if (!Number.isInteger(msg.index) || msg.index < 0 || msg.index >= bound.task.imageCount) return { ok: false, error: 'No such image' }
        return d.conn.fetchImage(bound.task.id, msg.index)
      }
      case 'conn:state':
        void d.conn.connect().catch(() => {})
        return { state: d.conn.state() }
      case 'conn:pair':
        return d.conn.pair(msg.code)
      case 'conn:unpair':
        await d.conn.unpair()
        return { ok: true }
      case 'compose:draft':
        return d.compose.draft({ notes: msg.notes, images: msg.images })
      case 'compose:open':
        return d.compose.open({ text: msg.text, images: msg.images })
      case 'analyze:link':
        return d.analyze.fromLink(msg.url)
    }
  }, { openTask })
}
