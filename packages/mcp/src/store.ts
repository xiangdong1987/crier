import fs from 'node:fs'
import crypto from 'node:crypto'
import {
  StoredTaskSchema, validateTaskInput, normalizeTaskInput, canTransition, toResult,
  type StoredTask, type TaskResult, type TaskStatus,
} from '@crier/protocol'
import { writeJsonAtomic } from './paths.ts'

const MAX_PUSH = 20
const RETENTION_MS = 30 * 24 * 3_600_000
const TERMINAL: TaskStatus[] = ['posted', 'skipped', 'expired', 'cancelled']

type Writer = (file: string, data: unknown) => Promise<void>
type MutResult = { ok: boolean; status: TaskStatus | null; error?: 'write_failed' }
type PushResult = { ok: true; id: string; duplicate: boolean } | { ok: false; reason: string }
type Patch = Partial<Pick<StoredTask, 'postedUrl' | 'finalBody' | 'finalTitle' | 'skipReason'>>

export class TaskStore {
  private tasks: StoredTask[]
  private chain: Promise<void> = Promise.resolve()
  private listeners = new Set<() => void>()

  private constructor(
    private file: string,
    private now: () => Date,
    tasks: StoredTask[],
    private write: Writer,
  ) {
    this.tasks = tasks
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
        tasks = parsed.tasks.map((t: unknown) => StoredTaskSchema.parse(t))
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

  /** Queue a write of the current state; resolves true if it landed. Listeners fire only on success. */
  private persist(): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      try {
        await this.write(this.file, { version: 1, tasks: this.tasks })
      } catch (e) {
        process.stderr.write(`crier: failed to write tasks: ${(e as Error).message}\n`)
        return false
      }
      for (const fn of [...this.listeners]) {
        try { fn() } catch (e) { process.stderr.write(`crier: onChange listener failed: ${(e as Error).message}\n`) }
      }
      return true
    }
    const p = this.chain.then(run)
    this.chain = p.then(() => undefined)
    return p
  }

  /** Resolves when all queued writes have landed. */
  flush(): Promise<void> {
    return this.chain
  }

  async push(inputs: unknown[], agent: string): Promise<PushResult[]> {
    const results: PushResult[] = []
    const inserted: Array<{ idx: number; task: StoredTask }> = []
    inputs.forEach((raw, i) => {
      if (i >= MAX_PUSH) {
        results.push({ ok: false, reason: `Too many tasks in one call (max ${MAX_PUSH})` })
        return
      }
      const v = validateTaskInput(raw)
      if (!v.ok) { results.push({ ok: false, reason: v.reason }); return }
      const ext = v.task.externalId
      const dup = ext ? this.tasks.find((t) => t.externalId === ext) : undefined
      if (dup) { results.push({ ok: true, id: dup.id, duplicate: true }); return }
      const task = normalizeTaskInput(v.task, this.now(), agent, crypto.randomUUID())
      this.tasks.push(task)
      inserted.push({ idx: results.length, task })
      results.push({ ok: true, id: task.id, duplicate: false })
    })
    if (inserted.length && !(await this.persist())) {
      const gone = new Set(inserted.map((x) => x.task))
      this.tasks = this.tasks.filter((t) => !gone.has(t))
      for (const x of inserted) results[x.idx] = { ok: false, reason: 'Could not save task' }
    }
    return results
  }

  list(statuses?: TaskStatus[]): StoredTask[] {
    return this.tasks.filter((t) => !statuses || statuses.includes(t.status))
  }

  resultsSince(iso?: string): TaskResult[] {
    return this.tasks.filter((t) => !iso || t.updatedAt > iso).map(toResult)
  }

  async transition(id: string, to: TaskStatus, patch: Patch = {}): Promise<MutResult> {
    const t = this.tasks.find((x) => x.id === id)
    if (!t) return { ok: false, status: null }
    if (!canTransition(t.status, to)) return { ok: false, status: t.status }
    const prev = { ...t }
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
    if (!(await this.persist())) {
      Object.assign(t, prev)
      return { ok: false, status: prev.status, error: 'write_failed' }
    }
    return { ok: true, status: to }
  }

  async edit(id: string, body: string, title?: string | null): Promise<MutResult> {
    const t = this.tasks.find((x) => x.id === id)
    if (!t) return { ok: false, status: null }
    if (t.status !== 'pending' && t.status !== 'opened') return { ok: false, status: t.status }
    const prev = { ...t }
    t.body = body
    t.finalBody = body
    if (title !== undefined && title !== null) {
      t.title = title
      t.finalTitle = title
    }
    t.updatedAt = this.now().toISOString()
    if (!(await this.persist())) {
      Object.assign(t, prev)
      return { ok: false, status: prev.status, error: 'write_failed' }
    }
    return { ok: true, status: t.status }
  }

  sweep(): number {
    const now = this.now()
    const at = now.toISOString()
    let n = 0
    for (const t of this.tasks) {
      if ((t.status === 'pending' || t.status === 'opened') && new Date(t.expiresAt) <= now) {
        t.status = 'expired'
        t.updatedAt = at
        n++
      }
    }
    const before = this.tasks.length
    this.tasks = this.tasks.filter(
      (t) => !(TERMINAL.includes(t.status) && now.getTime() - new Date(t.updatedAt).getTime() > RETENTION_MS),
    )
    n += before - this.tasks.length
    if (n > 0) void this.persist()  // fire-and-forget; failures are logged
    return n
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }
}
