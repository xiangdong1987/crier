import { z } from 'zod'
import { MAX_POST_IMAGES, POST_IMAGE_MAX_B64 } from './limits'
import { StoredTaskSchema, bodyField, titleField, httpUrl, TASK_STATUSES, MAX_IMAGES, IMAGE_MIME, type StoredTask, type TaskStatus } from './task'

/** The development build's ID, pinned by the public key in its manifest (load unpacked). */
export const EXTENSION_ID = 'hffkcogcdjkdefihffnankihckimdpil'
/** The Chrome Web Store build's ID, assigned by the store; it stays the same across updates. */
export const STORE_EXTENSION_ID = 'miifppmoalhfofecegddgdjmgcfllcna'
/** Crier builds that may ask for a pairing code over HTTP. */
export const EXTENSION_IDS: readonly string[] = [EXTENSION_ID, STORE_EXTENSION_ID]
/** HTTP path (POST) where the Crier extension fetches a pairing code without a terminal. */
export const AUTO_PAIR_PATH = '/pair-code'

export { FEATURE_ANALYZE_POST, FEATURE_DRAFT_POST, FEATURE_MARK_DONE, MAX_POST_IMAGES, POST_IMAGE_MAX_B64 } from './limits'

export type ExtToDaemon =
  | { type: 'hello'; key: string }
  | { type: 'pair'; code: string; extensionId: string }
  | { type: 'open'; id: string }
  | { type: 'skip'; id: string; reason?: string }
  /** `points`: what the human asked the AI polish to change, when this body came from it. */
  | { type: 'edit'; id: string; body: string; title?: string | null; points?: string }
  /** Without `url` the human marked it done by hand (needs FEATURE_MARK_DONE). */
  | { type: 'posted'; id: string; url?: string }
  /** Ask for image `index` of a task; answered with image_chunk messages. */
  | { type: 'image'; id: string; index: number }
  /** Ask the local AI to draft a reply to a post the human right-clicked; `id` is the request id. */
  | { type: 'draft_reply'; id: string; channel: 'x'; sourceUrl: string; author: string; text: string
      /** X's own label when it showed the reader a translation (e.g. "Translated from Japanese"); older daemons ignore it. */
      translatedFrom?: string }
  /** One screenshot for a draft_post, sent before it; `index` < MAX_POST_IMAGES. */
  | { type: 'draft_post_image'; id: string; index: number; mediaType: 'image/jpeg'; data: string }
  /** Ask the local AI to write a post from the human's notes and the `imageCount` images already sent under `id`. */
  | { type: 'draft_post'; id: string; channel: 'x'; notes: string; imageCount: number }
  /**
   * Take apart someone's post into the notes folder (needs FEATURE_ANALYZE_POST). `stats`: the counts X shows.
   * Answered like draft_reply: draft_accepted, then draft_done with `note`.
   */
  | { type: 'analyze_post'; id: string; channel: 'x'; sourceUrl: string; author: string; text: string; stats?: string; translatedFrom?: string }

export type DaemonToExt =
  | { type: 'paired'; key: string }
  | { type: 'welcome'; protocolVersion: number; features?: string[] }
  | { type: 'snapshot'; tasks: StoredTask[] }
  | { type: 'ping' }
  /** `status` is the task's current status when an action was refused because of it. */
  | { type: 'error'; code: 'bad_key' | 'bad_code' | 'bad_request'; message: string; status?: TaskStatus }
  | { type: 'ack'; id: string; status: TaskStatus }
  /** One piece of an image, base64 `data`, in `seq` order; `last` marks the final piece. */
  | { type: 'image_chunk'; id: string; index: number; seq: number; last: boolean; mime: string; data: string }
  /** A draft_reply was accepted; the result follows later as draft_done. */
  | { type: 'draft_accepted'; id: string }
  /** Sent on its own when drafting ends: the new task's id, or why it failed. `note`: an analysis note's path in the notes folder. */
  | { type: 'draft_done'; id: string; ok: boolean; taskId?: string; body?: string; note?: string; error?: string }

export const ExtToDaemonSchema: z.ZodType<ExtToDaemon> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), key: z.string() }),
  z.object({ type: z.literal('pair'), code: z.string(), extensionId: z.string() }),
  z.object({ type: z.literal('open'), id: z.string() }),
  z.object({ type: z.literal('skip'), id: z.string(), reason: z.string().max(2000).optional() }),
  z.object({ type: z.literal('edit'), id: z.string(), body: bodyField, title: titleField.nullable().optional(), points: z.string().max(2000).optional() }),
  z.object({ type: z.literal('posted'), id: z.string(), url: httpUrl.optional() }),
  z.object({ type: z.literal('image'), id: z.string(), index: z.number().int().min(0).max(MAX_IMAGES - 1) }),
  z.object({
    type: z.literal('draft_reply'), id: z.string().min(1).max(64), channel: z.literal('x'), sourceUrl: httpUrl,
    author: z.string().max(100), text: z.string().trim().min(1).max(5000), translatedFrom: z.string().max(100).optional(),
  }),
  z.object({
    type: z.literal('draft_post_image'), id: z.string().min(1).max(64), index: z.number().int().min(0).max(MAX_POST_IMAGES - 1),
    mediaType: z.literal('image/jpeg'), data: z.string().min(1).max(POST_IMAGE_MAX_B64),
  }),
  z.object({
    type: z.literal('draft_post'), id: z.string().min(1).max(64), channel: z.literal('x'),
    notes: z.string().max(5000), imageCount: z.number().int().min(0).max(MAX_POST_IMAGES),
  }),
  z.object({
    type: z.literal('analyze_post'), id: z.string().min(1).max(64), channel: z.literal('x'), sourceUrl: httpUrl,
    author: z.string().max(100), text: z.string().trim().min(1).max(5000),
    stats: z.string().max(500).optional(), translatedFrom: z.string().max(100).optional(),
  }),
])

export const DaemonToExtSchema: z.ZodType<DaemonToExt> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('paired'), key: z.string() }),
  z.object({ type: z.literal('welcome'), protocolVersion: z.number(), features: z.array(z.string()).optional() }),
  z.object({ type: z.literal('snapshot'), tasks: z.array(StoredTaskSchema) }),
  z.object({ type: z.literal('ping') }),
  z.object({ type: z.literal('error'), code: z.enum(['bad_key', 'bad_code', 'bad_request']), message: z.string(), status: z.enum(TASK_STATUSES).optional() }),
  z.object({ type: z.literal('ack'), id: z.string(), status: z.enum(TASK_STATUSES) }),
  z.object({
    type: z.literal('image_chunk'), id: z.string(), index: z.number().int().min(0).max(MAX_IMAGES - 1),
    seq: z.number().int().min(0), last: z.boolean(), mime: z.enum(Object.values(IMAGE_MIME) as [string, ...string[]]), data: z.string(),
  }),
  z.object({ type: z.literal('draft_accepted'), id: z.string() }),
  z.object({ type: z.literal('draft_done'), id: z.string(), ok: z.boolean(), taskId: z.string().optional(), body: z.string().optional(), note: z.string().optional(), error: z.string().optional() }),
])
