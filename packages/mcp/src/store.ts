import fs from 'node:fs'
import crypto from 'node:crypto'
import {
  StoredTaskSchema, validateTaskInput, normalizeTaskInput, canTransition, toResult, titleRequired,
  type StoredTask, type TaskResult, type TaskStatus,
} from '@crier/protocol'
import { writeJsonAtomic } from './paths.ts'

const MAX_PUSH = 20
const RETENTION_MS = 30 * 24 * 3_600_000
const TERMINAL: TaskStatus[] = ['posted', 'skipped', 'expired', 'cancelled']

type Writer = (file: string, data: unknown) => Promise<void>
type MutResult = { ok: boolean; status: TaskStatus | null; error?: 'write_failed'; reason?: string }
type PushResult = { ok: true; id: string; duplicate: boolean } | { ok: false; reason: string }
type Patch = Partial<Pick<StoredTask, 'postedUrl' | 'finalBody' | 'finalTitle' | 'skipReason'>>

export class TaskStore {
  private committed: StoredTask[]
  private chain: Promise<void> = Promise.resolve()
  private listeners = new Set<() => void>()

  private constructor(
    private file: string,
    private now: () => Date,
    tasks: StoredTask[],
    private write: Writer,
  ) {
    this.committed = tasks
  }

  static async open(file: string, now: () => Date, write: Writer = writeJsonAtomic): Promise<TaskStore> {
    let tasks: StoredTask[] = []
    let raw: string | null = null
    try {
      raw = await fs.promises.readFile(file, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw)
        if (!parsed || !Array.isArray(parsed.tasks)) throw new Error('bad shape')
        // Files written before images existed lack imageCount.
        tasks = parsed.tasks.map((t: unknown) => StoredTaskSchema.parse(t && typeof t === 'object' && !('imageCount' in t) ? { ...t, imageCount: 0 } : t))
      } catch (e) {
        const aside = `${file}.corrupt-${now().getTime()}`
        try {
          await fs.promises.rename(file, aside)
          process.stderr.write(`crier: tasks file unreadable (${(e as Error).message}); moved to ${aside}\n`)
        } catch (e2) {
          process.stderr.write(`crier: tasks file unreadable (${(e as Error).message}); could not move aside: ${(e2 as Error).message}\n`)
        }
        tasks = []
      }
    }
    return new TaskStore(file, now, tasks, write)
  }

  /**
   * One serial job per mutation: clone committed, apply to the clone, write it,
   * and only then publish it as the new committed state. A failed write discards the clone.
   */
  private enqueue<T>(
    mutate: (draft: StoredTask[]) => { result: T; changed: boolean },
    onWriteFailed: (result: T) => T,
  ): Promise<T> {
    const job = async (): Promise<T> => {
      const draft = this.committed.map((t) => ({ ...t }))
      const { result, changed } = mutate(draft)
      if (!changed) return result
      try {
        await this.write(this.file, { version: 1, tasks: draft })
      } catch (e) {
        process.stderr.write(`crier: failed to write tasks: ${(e as Error).message}\n`)
        return onWriteFailed(result)
      }
      this.committed = draft
      for (const fn of [...this.listeners]) {
        try { fn() } catch (e) { process.stderr.write(`crier: onChange listener failed: ${(e as Error).message}\n`) }
      }
      return result
    }
    const p = this.chain.then(job)
    this.chain = p.then(() => undefined, () => undefined)
    return p
  }

  /** Resolves when all queued mutations have settled. */
  flush(): Promise<void> {
    return this.chain
  }

  /** `ids[i]`, when given, becomes the id of a new task from `inputs[i]` (the daemon pre-assigns ids for staged images). */
  push(inputs: unknown[], agent: string, ids: (string | undefined)[] = []): Promise<PushResult[]> {
    return this.enqueue<PushResult[]>(
      (draft) => {
        const results: PushResult[] = []
        let changed = false
        inputs.forEach((raw, i) => {
          if (i >= MAX_PUSH) {
            results.push({ ok: false, reason: `Too many tasks in one call (max ${MAX_PUSH})` })
            return
          }
          const v = validateTaskInput(raw, this.now())
          if (!v.ok) { results.push({ ok: false, reason: v.reason }); return }
          const ext = v.task.externalId
          const dup = ext ? draft.find((t) => t.externalId === ext) : undefined
          if (dup) { results.push({ ok: true, id: dup.id, duplicate: true }); return }
          const task = normalizeTaskInput(v.task, this.now(), agent, ids[i] ?? crypto.randomUUID())
          draft.push(task)
          changed = true
          results.push({ ok: true, id: task.id, duplicate: false })
        })
        return { result: results, changed }
      },
      (results) => results.map((r) => (r.ok ? { ok: false as const, reason: 'Could not save task' } : r)),
    )
  }

  list(statuses?: TaskStatus[]): StoredTask[] {
    return this.committed.filter((t) => !statuses || statuses.includes(t.status))
  }

  /** Results of tasks updated strictly after `sinceMs` (epoch ms); all when omitted. */
  resultsSince(sinceMs?: number): TaskResult[] {
    return this.committed.filter((t) => sinceMs === undefined || Date.parse(t.updatedAt) > sinceMs).map(toResult)
  }

  transition(id: string, to: TaskStatus, patch: Patch = {}): Promise<MutResult> {
    let prev: TaskStatus | null = null
    return this.enqueue<MutResult>(
      (draft) => {
        const t = draft.find((x) => x.id === id)
        if (!t) return { result: { ok: false, status: null }, changed: false }
        if (!canTransition(t.status, to)) return { result: { ok: false, status: t.status }, changed: false }
        prev = t.status
        const at = this.now().toISOString()
        t.status = to
        t.updatedAt = at
        if (to === 'posted') {
          t.postedUrl = patch.postedUrl ?? null
          t.postedAt = at
        }
        if (to === 'skipped') t.skipReason = patch.skipReason ?? null
        if (patch.finalBody !== undefined) t.finalBody = patch.finalBody
        if (patch.finalTitle !== undefined) t.finalTitle = patch.finalTitle
        return { result: { ok: true, status: to }, changed: true }
      },
      () => ({ ok: false, status: prev, error: 'write_failed' }),
    )
  }

  edit(id: string, body: string, title?: string | null): Promise<MutResult> {
    return this.enqueue<MutResult>(
      (draft) => {
        const t = draft.find((x) => x.id === id)
        if (!t) return { result: { ok: false, status: null }, changed: false }
        if (t.status !== 'pending' && t.status !== 'opened') return { result: { ok: false, status: t.status }, changed: false }
        if (typeof title === 'string' && !title.trim() && titleRequired(t.channel, t.kind)) {
          return { result: { ok: false, status: t.status, reason: `${t.channel} original tasks require title` }, changed: false }
        }
        // finalBody / finalTitle record only what the human actually changed.
        let changed = false
        if (body !== t.body) { t.body = body; t.finalBody = body; changed = true }
        if (typeof title === 'string' && title !== t.title) { t.title = title; t.finalTitle = title; changed = true }
        if (changed) t.updatedAt = this.now().toISOString()
        return { result: { ok: true, status: t.status }, changed }
      },
      (r) => ({ ok: false, status: r.status, error: 'write_failed' }),
    )
  }

  /** Expire overdue tasks and purge old terminal ones. Failures are logged; returns 0 if nothing was saved. */
  sweep(): Promise<number> {
    return this.enqueue<number>(
      (draft) => {
        const now = this.now()
        const at = now.toISOString()
        let n = 0
        for (const t of draft) {
          if ((t.status === 'pending' || t.status === 'opened') && new Date(t.expiresAt) <= now) {
            t.status = 'expired'
            t.updatedAt = at
            n++
          }
        }
        const keep = draft.filter(
          (t) => !(TERMINAL.includes(t.status) && now.getTime() - new Date(t.updatedAt).getTime() > RETENTION_MS),
        )
        n += draft.length - keep.length
        draft.splice(0, draft.length, ...keep)
        return { result: n, changed: n > 0 }
      },
      () => 0,
    )
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }
}
