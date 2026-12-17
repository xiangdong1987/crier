import { z } from 'zod'

export const PROTOCOL_VERSION = 3

export const CHANNELS = ['x', 'reddit', 'xiaohongshu', 'v2ex', 'hn'] as const
export type Channel = (typeof CHANNELS)[number]
export const TASK_STATUSES = ['pending', 'opened', 'posted', 'skipped', 'expired', 'cancelled'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]

const HOUR = 3_600_000
export const httpUrl = z.string().url().refine((u) => /^https?:\/\//i.test(u), 'must be an http(s) URL')
const community = z
  .string()
  .transform((s) => s.trim().replace(/^\/?r\//i, '').replace(/\/+$/, ''))
  .pipe(z.string().min(1).max(50))

/** Images a Xiaohongshu task may carry: local absolute paths, copied by the daemon at push time. */
export const MAX_IMAGES = 9
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const IMAGE_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }
/** Lower-case extension of a path when it is an allowed image type, else null. */
export function imageExt(p: string): string | null {
  const m = /\.([A-Za-z0-9]+)$/.exec(p)
  const ext = m ? m[1].toLowerCase() : ''
  return ext in IMAGE_MIME ? ext : null
}

export const bodyField = z.string().refine((s) => s.trim().length > 0, 'body must not be empty').pipe(z.string().max(10_000))
export const titleField = z.string().max(300)

export const TaskInput = z.object({
  channel: z.enum(CHANNELS),
  kind: z.enum(['reply', 'original']),
  body: bodyField,
  title: titleField.optional(),
  community: community.optional(),
  sourceUrl: httpUrl.optional(),
  sourceSummary: z.string().max(2000).optional(),
  reason: z.string().max(2000).optional(),
  expiresAt: z.string().datetime({ offset: true }).optional(),
  externalId: z.string().min(1).optional(),
  images: z.array(z.string().min(1).max(4096)).min(1).max(MAX_IMAGES).optional(),
})
export type TaskInput = z.infer<typeof TaskInput>

export interface StoredTask {
  id: string
  agent: string
  channel: Channel
  kind: 'reply' | 'original'
  body: string
  title: string | null
  community: string | null
  sourceUrl: string | null
  sourceSummary: string | null
  reason: string | null
  externalId: string | null
  status: TaskStatus
  createdAt: string
  updatedAt: string
  expiresAt: string
  postedUrl: string | null
  postedAt: string | null
  finalBody: string | null
  finalTitle: string | null
  skipReason: string | null
  /** Number of images the daemon holds for this task (0 = none). */
  imageCount: number
}

export const StoredTaskSchema: z.ZodType<StoredTask> = z.object({
  id: z.string(),
  agent: z.string(),
  channel: z.enum(CHANNELS),
  kind: z.enum(['reply', 'original']),
  body: z.string(),
  title: z.string().nullable(),
  community: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  sourceSummary: z.string().nullable(),
  reason: z.string().nullable(),
  externalId: z.string().nullable(),
  status: z.enum(TASK_STATUSES),
  createdAt: z.string(),
  updatedAt: z.string(),
  expiresAt: z.string(),
  postedUrl: z.string().nullable(),
  postedAt: z.string().nullable(),
  finalBody: z.string().nullable(),
  finalTitle: z.string().nullable(),
  skipReason: z.string().nullable(),
  imageCount: z.number().int().min(0).max(MAX_IMAGES),
})

export interface TaskResult {
  id: string
  externalId: string | null
  status: TaskStatus
  postedUrl: string | null
  postedAt: string | null
  finalBody: string | null
  finalTitle: string | null
  skipReason: string | null
  updatedAt: string
}

/** Whether a task of this channel and kind must carry a non-empty title. */
export function titleRequired(channel: Channel, kind: 'reply' | 'original'): boolean {
  return kind === 'original' && (channel === 'reddit' || channel === 'xiaohongshu' || channel === 'v2ex')
}

function businessRule(t: TaskInput, now?: Date): string | null {
  if (t.kind === 'reply' && !t.sourceUrl) return 'reply tasks require sourceUrl'
  if (t.channel === 'reddit' && t.kind === 'original' && (!t.title?.trim() || !t.community)) return 'reddit original tasks require title and community'
  if (titleRequired(t.channel, t.kind) && !t.title?.trim()) return `${t.channel} original tasks require title`
  if (t.images) {
    if (t.channel !== 'xiaohongshu') return 'images are only supported for xiaohongshu'
    for (const [i, p] of t.images.entries()) {
      if (!/^(\/|[A-Za-z]:[\\/])/.test(p)) return `images[${i}]: must be an absolute path`
      if (!imageExt(p)) return `images[${i}]: only png, jpg, jpeg or webp`
    }
  }
  if (now && t.expiresAt && Date.parse(t.expiresAt) <= now.getTime()) return 'expiresAt must be in the future'
  return null
}

/** Validate one pushed task. Pass `now` to also reject an `expiresAt` that is already past. */
export function validateTaskInput(raw: unknown, now?: Date): { ok: true; task: TaskInput } | { ok: false; reason: string } {
  const parsed = TaskInput.safeParse(raw)
  if (!parsed.success) {
    const i = parsed.error.issues[0]
    return { ok: false, reason: `${i.path.join('.') || 'task'}: ${i.message}` }
  }
  const reason = businessRule(parsed.data, now)
  return reason ? { ok: false, reason } : { ok: true, task: parsed.data }
}

const ALLOWED: Record<TaskStatus, TaskStatus[]> = {
  pending: ['opened', 'skipped', 'expired', 'cancelled'],
  opened: ['posted', 'skipped', 'expired', 'cancelled'],
  posted: [], skipped: [], expired: [], cancelled: [],
}
export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return ALLOWED[from].includes(to)
}

export function normalizeTaskInput(input: TaskInput, now: Date, agent: string, id: string): StoredTask {
  const iso = now.toISOString()
  const ttl = input.kind === 'reply' ? 48 * HOUR : 7 * 24 * HOUR
  return {
    id, agent,
    channel: input.channel, kind: input.kind, body: input.body,
    title: input.title ?? null,
    community: input.community ?? null,
    sourceUrl: input.sourceUrl ?? null,
    sourceSummary: input.sourceSummary ?? null,
    reason: input.reason ?? null,
    externalId: input.externalId ?? null,
    status: 'pending',
    createdAt: iso, updatedAt: iso,
    expiresAt: input.expiresAt ? new Date(input.expiresAt).toISOString() : new Date(now.getTime() + ttl).toISOString(),
    postedUrl: null, postedAt: null, finalBody: null, finalTitle: null, skipReason: null,
    imageCount: input.images?.length ?? 0,
  }
}

export function toResult(t: StoredTask): TaskResult {
  return {
    id: t.id, externalId: t.externalId, status: t.status, postedUrl: t.postedUrl, postedAt: t.postedAt,
    finalBody: t.finalBody, finalTitle: t.finalTitle, skipReason: t.skipReason, updatedAt: t.updatedAt,
  }
}
