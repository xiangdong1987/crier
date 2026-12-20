import fs from 'node:fs'
import os from 'node:os'
import http from 'node:http'
import path from 'node:path'
import crypto from 'node:crypto'
import type { Duplex } from 'node:stream'
import { WebSocketServer, WebSocket, type RawData } from 'ws'
import { AUTO_PAIR_PATH, EXTENSION_IDS, ExtToDaemonSchema, FEATURE_ANALYZE_POST, FEATURE_DRAFT_POST, FEATURE_MARK_DONE, MAX_POST_IMAGES, PROTOCOL_VERSION, TASK_STATUSES, validateTaskInput, type DaemonToExt, type ExtToDaemon, type TaskStatus } from '@crier/protocol'
import { z } from 'zod'
import { writeJsonAtomic } from './paths.ts'
import { Pairing, EXTENSION_ID_RE } from './pairing.ts'
import { TaskStore } from './store.ts'
import { CHUNK_BYTES, dropImages, pruneImages, readImage, stageImages } from './images.ts'
import { addPoints, readVault, savePatterns, takePoints, vaultContext, writeAnalysisNote, writePostedNote } from './vault.ts'
import { buildAnalyzePrompt, buildMergePrompt, cleanMarkdown } from './analyze.ts'
import { buildPostPrompt, parseStreamResult, postCommand, streamError, postStdin, type PostImage } from './post.ts'
import { buildPrompt, cleanReply, replyCommand, runGenerator } from './reply.ts'

export interface DaemonHandle {
  port: number
  localToken: string
  close(): Promise<void>
  /** Resolves once the daemon has shut down, whether via close() or an /agent shutdown. */
  closed: Promise<void>
}

const HOST = '127.0.0.1'
const PORT_TRIES = 10
const MAX_PAYLOAD = 256 * 1024
const AUTH_TIMEOUT_MS = 5000
const MAX_UNAUTHED_EXT = 8
const SWEEP_MS = 60_000
const EXT_PREFIX = 'chrome-extension://'
const SNAPSHOT_RECENT_MS = 24 * 3_600_000
const MAX_PUSH = 20
const MAX_DRAFTING = 2
const REPLY_TIMEOUT_MS = 60_000
const POST_TIMEOUT_MS = 90_000
/** Per AI call of an analysis (the analysis, then the merge into the patterns file). */
const ANALYZE_TIMEOUT_MS = 150_000
const POST_IMAGE_TTL_MS = 30_000

const AgentRequest = z.object({
  id: z.union([z.string(), z.number()]),
  method: z.string(),
  params: z.unknown().optional(),
})
const Statuses = z.array(z.enum(TASK_STATUSES)).optional()

function isPostImageFrame(data: RawData): boolean {
  try { return (JSON.parse(String(data)) as { type?: unknown } | null)?.type === 'draft_post_image' } catch { return false }
}

function reject(socket: Duplex, status: number, text: string) {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.destroy()
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest()
const tokenMatches = (given: string, expected: string) => crypto.timingSafeEqual(sha(given), sha(expected))

function listen(server: http.Server, port: number): Promise<boolean> {
  return new Promise((resolve, rejectP) => {
    const onError = (e: NodeJS.ErrnoException) => {
      server.off('listening', onListening)
      if (e.code === 'EADDRINUSE') resolve(false); else rejectP(e)
    }
    const onListening = () => { server.off('error', onError); resolve(true) }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, HOST)
  })
}

export async function startDaemon(opts: {
  home: string; basePort?: number; now?: () => Date; heartbeatMs?: number; authTimeoutMs?: number
  /** Turns a prompt into reply text; defaults to the local AI command (see reply.ts). */
  generate?: (prompt: string) => Promise<string>
  /** Turns notes and screenshots into post text; defaults to the local AI command (see post.ts). */
  generatePost?: (input: { prompt: string; images: PostImage[] }) => Promise<string>
  /** Runs one analysis prompt (see analyze.ts); defaults to the local AI command with no tools. */
  analyze?: (prompt: string) => Promise<string>
}): Promise<DaemonHandle> {
  const { home } = opts
  const basePort = opts.basePort ?? 47621
  const now = opts.now ?? (() => new Date())
  const heartbeatMs = opts.heartbeatMs ?? 20_000
  const authTimeoutMs = opts.authTimeoutMs ?? AUTH_TIMEOUT_MS
  const generate = opts.generate ?? ((prompt: string) => runGenerator(replyCommand(process.env), prompt, { cwd: home, timeoutMs: REPLY_TIMEOUT_MS }))
  const generatePost = opts.generatePost ?? (async ({ prompt, images }: { prompt: string; images: PostImage[] }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-post-'))
    try {
      return parseStreamResult(await runGenerator(postCommand(process.env), postStdin(prompt, images), { cwd: dir, timeoutMs: POST_TIMEOUT_MS, failureFromStdout: streamError }))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
  const analyze = opts.analyze ?? ((prompt: string) => runGenerator(replyCommand(process.env), prompt, { cwd: home, timeoutMs: ANALYZE_TIMEOUT_MS }))
  fs.mkdirSync(home, { recursive: true, mode: 0o700 })

  const store = await TaskStore.open(path.join(home, 'tasks.json'), now)
  const pairing = await Pairing.open(path.join(home, 'pairing.json'), () => now().getTime())
  const localToken = crypto.randomBytes(32).toString('hex')
  const daemonFile = path.join(home, 'daemon.json')

  let ext: WebSocket | null = null
  const unauthedExt = new Set<WebSocket>()
  const sockets = new Set<WebSocket>()
  const send = (ws: WebSocket, m: DaemonToExt | object) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m))
  }
  // Open tasks plus terminal ones from the last day: the panel only shows today's recent finishes.
  const snapshot = (): DaemonToExt => {
    const cutoff = now().getTime() - SNAPSHOT_RECENT_MS
    return {
      type: 'snapshot',
      tasks: store.list().filter((t) => t.status === 'pending' || t.status === 'opened' || Date.parse(t.updatedAt) >= cutoff),
    }
  }
  // Image folders live only while their task is open; ids being staged by a push are kept too.
  const staging = new Set<string>()
  const prune = () => {
    const keep = new Set([...staging, ...store.list(['pending', 'opened']).map((t) => t.id)])
    return pruneImages(home, keep).catch((e) => process.stderr.write(`crier: could not prune images: ${(e as Error).message}\n`))
  }
  const unsubscribe = store.onChange(() => {
    if (ext) send(ext, snapshot())
    void prune()
  })
  void prune()

  /** Validate every task, copy the images of valid ones, then store them; per-task results stay in order. */
  async function pushTasks(tasks: unknown[], agent: string) {
    const ids: (string | undefined)[] = []
    const early: ({ ok: false; reason: string } | null)[] = []
    for (const [i, raw] of tasks.entries()) {
      if (i >= MAX_PUSH) { ids.push(undefined); early.push({ ok: false, reason: `Too many tasks in one call (max ${MAX_PUSH})` }); continue }
      const v = validateTaskInput(raw, now())
      if (!v.ok || !v.task.images) { ids.push(undefined); early.push(null); continue }
      const id = crypto.randomUUID()
      staging.add(id)
      const r = await stageImages(home, id, v.task.images)
      ids.push(r.ok ? id : undefined)
      early.push(r.ok ? null : r)
      if (!r.ok) staging.delete(id)
    }
    try {
      const pushIdx = tasks.map((_, i) => i).filter((i) => !early[i])
      const stored = await store.push(pushIdx.map((i) => tasks[i]), agent, pushIdx.map((i) => ids[i]))
      const results = tasks.map((_, i) => early[i] ?? stored[pushIdx.indexOf(i)])
      // Staged folders of tasks that were not stored under that id (duplicate, save failure) are dropped.
      for (const [i, id] of ids.entries()) {
        const r = results[i]
        if (id && !(r.ok && r.id === id && !r.duplicate)) await dropImages(home, id)
      }
      return results
    } finally {
      for (const id of ids) if (id) staging.delete(id)
    }
  }

  async function sendImage(ws: WebSocket, id: string, index: number) {
    const t = store.list().find((x) => x.id === id)
    if (!t) { send(ws, { type: 'error', code: 'bad_request', message: `unknown task ${id}` }); return }
    if (t.status !== 'pending' && t.status !== 'opened') {
      send(ws, { type: 'error', code: 'bad_request', message: `task ${id} is ${t.status}; its images are gone`, status: t.status })
      return
    }
    if (index >= t.imageCount) {
      send(ws, { type: 'error', code: 'bad_request', message: `task ${id} has ${t.imageCount} image(s)`, status: t.status })
      return
    }
    const img = await readImage(home, id, index)
    if (!img) { send(ws, { type: 'error', code: 'bad_request', message: `image ${index} of task ${id} is missing`, status: t.status }); return }
    const total = Math.max(1, Math.ceil(img.data.length / CHUNK_BYTES))
    for (let seq = 0; seq < total; seq++) {
      const data = img.data.subarray(seq * CHUNK_BYTES, (seq + 1) * CHUNK_BYTES).toString('base64')
      send(ws, { type: 'image_chunk', id, index, seq, last: seq === total - 1, mime: img.mime, data })
    }
  }

  /** What is being drafted right now: a reply's source URL, or `post:<id>` for a composed post. */
  const drafting = new Set<string>()
  /** Screenshots that arrived ahead of their draft_post, by id; dropped 30 s after the first one. */
  const postImages = new Map<string, { images: PostImage[]; timer: NodeJS.Timeout }>()

  function storePostImage(m: Extract<ExtToDaemon, { type: 'draft_post_image' }>) {
    let entry = postImages.get(m.id)
    if (!entry) {
      if (postImages.size >= MAX_POST_IMAGES) return
      const timer = setTimeout(() => postImages.delete(m.id), POST_IMAGE_TTL_MS)
      timer.unref()
      entry = { images: [], timer }
      postImages.set(m.id, entry)
    }
    entry.images[m.index] = { mediaType: m.mediaType, data: m.data }
  }

  function takePostImages(id: string): PostImage[] {
    const entry = postImages.get(id)
    if (!entry) return []
    clearTimeout(entry.timer)
    postImages.delete(id)
    return entry.images
  }

  /** Draft a post in the background; the result goes to whichever extension is connected by then. No task is stored. */
  async function draftPost(m: Extract<ExtToDaemon, { type: 'draft_post' }>, images: PostImage[]) {
    const done = (r: { ok: boolean; body?: string; error?: string }) => {
      if (ext) send(ext, { type: 'draft_done', id: m.id, ...r })
      else if (!r.ok) process.stderr.write(`crier: post draft failed: ${r.error}\n`)
    }
    try {
      // Sparse or short arrays mean an image never arrived.
      if (images.length !== m.imageCount || Array.from(images).some((i) => !i)) {
        done({ ok: false, error: 'some images did not arrive; try again' })
        return
      }
      const ctx = vaultContext(home)
      const body = cleanReply(await generatePost({ prompt: buildPostPrompt(ctx.voice, m.notes, m.imageCount, ctx.facts, ctx.patterns), images }))
      done(body ? { ok: true, body } : { ok: false, error: 'the AI returned an empty post' })
    } catch (e) {
      done({ ok: false, error: (e as Error).message })
    } finally {
      drafting.delete(`post:${m.id}`)
    }
  }

  /** Draft in the background, store it as a reply task, and tell whichever extension is connected by then. */
  async function draftReply(m: Extract<ExtToDaemon, { type: 'draft_reply' }>) {
    const done = (r: { ok: boolean; taskId?: string; body?: string; error?: string }) => {
      if (ext) send(ext, { type: 'draft_done', id: m.id, ...r })
      else if (!r.ok) process.stderr.write(`crier: reply draft failed: ${r.error}\n`)
    }
    try {
      const ctx = vaultContext(home)
      const body = cleanReply(await generate(buildPrompt(ctx.voice, m, ctx.facts)))
      if (!body) { done({ ok: false, error: 'the AI returned an empty reply' }); return }
      const [r] = await store.push([{
        channel: 'x', kind: 'reply', body, sourceUrl: m.sourceUrl, sourceSummary: m.text.slice(0, 200), reason: 'Right-click reply',
      }], 'right-click')
      done(r.ok ? { ok: true, taskId: r.id, body } : { ok: false, error: r.reason })
    } catch (e) {
      done({ ok: false, error: (e as Error).message })
    } finally {
      drafting.delete(m.sourceUrl)
    }
  }

  /** Take a post apart into a note, then merge the lessons into the patterns file. No task is stored. */
  async function analyzePost(m: Extract<ExtToDaemon, { type: 'analyze_post' }>) {
    const done = (r: { ok: boolean; note?: string; error?: string }) => {
      if (ext) send(ext, { type: 'draft_done', id: m.id, ...r })
      else if (!r.ok) process.stderr.write(`crier: analysis failed: ${r.error}\n`)
    }
    let note: string | null = null
    try {
      const ctx = vaultContext(home)
      const analysis = cleanMarkdown(await analyze(buildAnalyzePrompt(m, ctx.voice)))
      if (!analysis) { done({ ok: false, error: 'the AI returned an empty analysis' }); return }
      note = await writeAnalysisNote(home, m, analysis, now())
      if (!note) { done({ ok: false, error: 'no notes folder' }); return }
      try {
        const merged = cleanMarkdown(await analyze(buildMergePrompt(ctx.patterns, analysis)))
        if (!merged) throw new Error('the AI returned an empty file')
        await savePatterns(home, merged)
      } catch (e) {
        done({ ok: false, note, error: `saved the analysis, but the patterns file was not updated: ${(e as Error).message}` })
        return
      }
      done({ ok: true, note })
    } catch (e) {
      done({ ok: false, ...(note ? { note } : {}), error: (e as Error).message })
    } finally {
      drafting.delete(`analyze:${m.sourceUrl}`)
    }
  }

  // ---------- /ext ----------
  async function handleExtAction(ws: WebSocket, m: ExtToDaemon) {
    let r: Awaited<ReturnType<TaskStore['transition']>>
    let target: TaskStatus | null = null
    switch (m.type) {
      case 'open': r = await store.transition(m.id, (target = 'opened')); break
      case 'skip': r = await store.transition(m.id, (target = 'skipped'), { skipReason: m.reason ?? null }); break
      case 'posted': r = await store.transition(m.id, (target = 'posted'), { postedUrl: m.url ?? null }); break
      case 'edit': r = await store.edit(m.id, m.body, m.title); break
      case 'image': await sendImage(ws, m.id, m.index); return
      case 'draft_reply': {
        const refuse = drafting.has(m.sourceUrl) ? 'already drafting a reply to this post'
          : drafting.size >= MAX_DRAFTING ? 'too many replies drafting; try again shortly' : null
        if (refuse) { send(ws, { type: 'error', code: 'bad_request', message: refuse }); return }
        drafting.add(m.sourceUrl)
        send(ws, { type: 'draft_accepted', id: m.id })
        void draftReply(m)
        return
      }
      case 'analyze_post': {
        const key = `analyze:${m.sourceUrl}`
        const refuse = !readVault(home) ? 'set a notes folder first: crier-mcp vault <folder>'
          : drafting.has(key) ? 'already analyzing this post'
          : drafting.size >= MAX_DRAFTING ? 'too many drafts running; try again shortly' : null
        if (refuse) { send(ws, { type: 'error', code: 'bad_request', message: refuse }); return }
        drafting.add(key)
        send(ws, { type: 'draft_accepted', id: m.id })
        void analyzePost(m)
        return
      }
      case 'draft_post_image': {
        // Never answered, even when dropped: draft_post then fails with the missing-images error.
        storePostImage(m)
        return
      }
      case 'draft_post': {
        const key = `post:${m.id}`
        const refuse = m.notes.trim() === '' && m.imageCount === 0 ? 'nothing to write from'
          : drafting.has(key) ? 'already drafting this post'
          : drafting.size >= MAX_DRAFTING ? 'too many drafts running; try again shortly' : null
        if (refuse) { takePostImages(m.id); send(ws, { type: 'error', code: 'bad_request', message: refuse }); return }
        drafting.add(key)
        send(ws, { type: 'draft_accepted', id: m.id })
        void draftPost(m, takePostImages(m.id))
        return
      }
      default:
        send(ws, { type: 'error', code: 'bad_request', message: `unexpected ${m.type} after hello` })
        return
    }
    if (r.ok && r.status) {
      send(ws, { type: 'ack', id: m.id, status: r.status })
      afterAction(m, r.status)
      return
    }
    // A repeated or late action that the task already reflects is a success, not a conflict.
    // A repeated `posted` only counts when it carries the same url (or none); a different one would be dropped.
    const conflictingUrl = m.type === 'posted' && m.url !== undefined && store.list().find((t) => t.id === m.id)?.postedUrl !== m.url
    if (!r.error && target !== null && r.status === target && !conflictingUrl) { send(ws, { type: 'ack', id: m.id, status: target }); return }
    const message = r.error === 'write_failed'
      ? `could not save; task status is ${r.status}`
      : r.status === null ? `unknown task ${m.id}`
      : conflictingUrl && r.status === 'posted' ? 'task already posted with a different url'
      : r.reason ?? `cannot ${m.type} task in status ${r.status}`
    send(ws, r.status === null
      ? { type: 'error', code: 'bad_request', message }
      : { type: 'error', code: 'bad_request', message, status: r.status })
  }

  /** Vault memory: keep polish points, and write a note once a task is posted. Never fails the action. */
  function afterAction(m: ExtToDaemon, status: TaskStatus) {
    try {
      if (m.type === 'edit' && m.points) addPoints(home, m.id, m.points)
      if (m.type === 'skip') takePoints(home, m.id)
      if (m.type !== 'posted' || status !== 'posted') return
      const task = store.list().find((t) => t.id === m.id)
      if (!task) return
      void writePostedNote(home, task, takePoints(home, m.id))
        .catch((e: unknown) => process.stderr.write(`crier: could not write the vault note: ${(e as Error).message}\n`))
    } catch (e) {
      process.stderr.write(`crier: vault memory failed: ${(e as Error).message}\n`)
    }
  }

  function onExtConnection(ws: WebSocket, origin: string) {
    let authed = false
    let busy = false
    let heartbeat: NodeJS.Timeout | null = null
    unauthedExt.add(ws)
    const authTimer = setTimeout(() => { if (!authed) ws.close(4001, 'auth timeout') }, authTimeoutMs)
    const fail = (code: 'bad_key' | 'bad_code' | 'bad_request', message: string) => {
      send(ws, { type: 'error', code, message })
      ws.close(4003, code)
    }

    ws.on('close', () => {
      unauthedExt.delete(ws)
      clearTimeout(authTimer)
      if (heartbeat) clearInterval(heartbeat)
      if (ext === ws) ext = null
    })

    ws.on('message', async (data: RawData, isBinary: boolean) => {
      let parsed: ExtToDaemon
      try {
        const res = ExtToDaemonSchema.safeParse(isBinary ? undefined : JSON.parse(String(data)))
        if (!res.success) throw new Error(res.error.issues[0]?.message ?? 'invalid message')
        parsed = res.data
      } catch (e) {
        // Image frames are never answered: the extension waits for exactly one reply to its draft_post.
        if (authed && !isBinary && isPostImageFrame(data)) {
          process.stderr.write(`crier: dropped a malformed draft_post_image: ${(e as Error).message}\n`)
          return
        }
        if (authed) send(ws, { type: 'error', code: 'bad_request', message: `malformed message: ${(e as Error).message}` })
        else fail('bad_request', 'malformed message')
        return
      }

      if (authed) {
        try {
          await handleExtAction(ws, parsed)
        } catch (e) {
          process.stderr.write(`crier: extension ${parsed.type} failed: ${(e as Error).message}\n`)
          send(ws, { type: 'error', code: 'bad_request', message: 'internal error' })
        }
        return
      }
      if (busy) return
      busy = true
      try {
        if (parsed.type === 'pair') {
          const host = origin.slice(EXT_PREFIX.length)
          if (parsed.extensionId !== host || !EXTENSION_ID_RE.test(host)) { fail('bad_request', 'extensionId does not match origin'); return }
          let key: string | null
          try {
            key = await pairing.redeem(parsed.code, parsed.extensionId)
          } catch (e) {
            process.stderr.write(`crier: could not save pairing: ${(e as Error).message}\n`)
            fail('bad_request', 'pairing could not be saved')
            return
          }
          if (!key) { fail('bad_code', 'pairing code is wrong or expired'); return }
          if (ext) ext.close(4002, 'repaired')
          send(ws, { type: 'paired', key })
          ws.close(1000, 'paired')
          return
        }
        if (parsed.type === 'hello') {
          if (!pairing.verify(parsed.key, origin)) { fail('bad_key', 'key rejected'); return }
          authed = true
          unauthedExt.delete(ws)
          clearTimeout(authTimer)
          if (ext && ext !== ws) ext.close(4000, 'replaced')
          ext = ws
          send(ws, { type: 'welcome', protocolVersion: PROTOCOL_VERSION, features: [FEATURE_DRAFT_POST, FEATURE_MARK_DONE, FEATURE_ANALYZE_POST] })
          send(ws, snapshot())
          heartbeat = setInterval(() => send(ws, { type: 'ping' }), heartbeatMs)
          return
        }
        fail('bad_request', 'expected hello or pair')
      } catch (e) {
        // Nothing an unauthenticated peer sends may become an unhandled rejection.
        process.stderr.write(`crier: extension handshake failed: ${(e as Error).message}\n`)
        fail('bad_request', 'internal error')
      } finally {
        busy = false
      }
    })
  }

  // ---------- /agent ----------
  let closing: Promise<void> | null = null
  let markClosed!: () => void
  const closed = new Promise<void>((r) => { markClosed = r })

  async function agentMethod(method: string, params: unknown): Promise<unknown> {
    const p = (params ?? {}) as Record<string, unknown>
    switch (method) {
      case 'push': {
        const { tasks, agent } = z.object({ tasks: z.array(z.unknown()), agent: z.string().min(1).max(100) }).parse(p)
        return pushTasks(tasks, agent)
      }
      case 'list': return store.list(Statuses.parse(p.statuses) as TaskStatus[] | undefined)
      case 'results': {
        const since = z.string().optional().parse(p.since)
        if (since === undefined) return store.resultsSince()
        const t = Date.parse(since)
        if (Number.isNaN(t)) throw new Error('since must be an ISO 8601 date-time')
        return store.resultsSince(t)
      }
      case 'cancel': {
        const id = z.string().parse(p.id)
        const r = await store.transition(id, 'cancelled')
        if (r.ok) return { id, status: r.status }
        if (r.error === 'write_failed') throw new Error(`could not save; task status is ${r.status}`)
        throw new Error(r.status === null ? `unknown task ${id}` : `cannot cancel task in status ${r.status}`)
      }
      case 'status': return {
        extensionConnected: ext !== null,
        paired: pairing.paired,
        pending: store.list(['pending']).length,
        protocolVersion: PROTOCOL_VERSION,
      }
      case 'pairCode': {
        const code = pairing.issueCode()
        return { code, expiresAt: new Date(pairing.codeExpiresAt!).toISOString() }
      }
      case 'unpair': {
        await pairing.clear()
        ext?.close(4004, 'unpaired')
        return { ok: true }
      }
      case 'shutdown': return { ok: true }
      default: throw new Error(`unknown method ${method}`)
    }
  }

  function onAgentConnection(ws: WebSocket) {
    ws.on('message', async (data: RawData) => {
      let req: z.infer<typeof AgentRequest>
      try {
        req = AgentRequest.parse(JSON.parse(String(data)))
      } catch {
        send(ws, { id: null, error: { message: 'malformed request' } })
        return
      }
      try {
        const result = await agentMethod(req.method, req.params)
        send(ws, { id: req.id, result })
        if (req.method === 'shutdown') void handle.close()
      } catch (e) {
        const message = e instanceof z.ZodError ? `invalid params: ${e.issues[0]?.message}` : (e as Error).message
        send(ws, { id: req.id, error: { message } })
      }
    })
  }

  // ---------- server ----------
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD })
  /**
   * Pairing without a terminal: the Crier extension (pinned ID) POSTs here for a code, then pairs as usual.
   * The Host check stops DNS rebinding; the Origin check stops web pages and other extensions. While a paired
   * extension is connected no code is handed out, so a look-alike cannot take the pairing over.
   */
  function autoPair(req: http.IncomingMessage, res: http.ServerResponse) {
    const deny = (status: number, text: string) => { res.writeHead(status, { 'Content-Type': 'text/plain' }).end(text) }
    if (req.method !== 'POST') return deny(405, 'Method Not Allowed')
    if (req.headers.host !== `${HOST}:${port}`) return deny(403, 'Forbidden')
    const origin = req.headers.origin ?? ''
    if (!origin.startsWith(EXT_PREFIX) || !EXTENSION_IDS.includes(origin.slice(EXT_PREFIX.length))) return deny(403, 'Forbidden')
    if (ext) return deny(409, 'an extension is already connected')
    const code = pairing.issueCode()
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ code, expiresAt: new Date(pairing.codeExpiresAt!).toISOString() }))
  }

  const server = http.createServer((req, res) => {
    let pathname = ''
    try { pathname = new URL(req.url ?? '/', 'http://localhost').pathname } catch { /* 404 below */ }
    if (pathname === AUTO_PAIR_PATH) return autoPair(req, res)
    res.writeHead(404).end()
  })

  wss.on('error', (e) => process.stderr.write(`crier: websocket server error: ${e.message}\n`))
  // Protocol errors (oversize/invalid frames) must never become uncaught exceptions.
  const track = (ws: WebSocket, kind: string) => {
    sockets.add(ws)
    ws.on('error', (e) => {
      process.stderr.write(`crier: ${kind} connection error: ${e.message}\n`)
      ws.terminate()
    })
    ws.on('close', () => sockets.delete(ws))
  }

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    let pathname: string
    try { pathname = new URL(req.url ?? '/', 'http://localhost').pathname } catch { return reject(socket, 400, 'Bad Request') }
    const origin = req.headers.origin
    if (pathname === '/agent') {
      if (origin !== undefined) return reject(socket, 403, 'Forbidden')
      const auth = req.headers.authorization ?? ''
      const m = /^Bearer (\S+)$/.exec(auth)
      if (!m || !tokenMatches(m[1], localToken)) return reject(socket, 401, 'Unauthorized')
      wss.handleUpgrade(req, socket, head, (ws) => { track(ws, 'agent'); onAgentConnection(ws) })
      return
    }
    if (pathname === '/ext') {
      if (!origin || !origin.startsWith(EXT_PREFIX)) return reject(socket, 403, 'Forbidden')
      if (pairing.paired && origin !== `${EXT_PREFIX}${pairing.extensionId}`) return reject(socket, 403, 'Forbidden')
      if (unauthedExt.size >= MAX_UNAUTHED_EXT) return reject(socket, 503, 'Service Unavailable')
      wss.handleUpgrade(req, socket, head, (ws) => { track(ws, 'ext'); onExtConnection(ws, origin) })
      return
    }
    reject(socket, 404, 'Not Found')
  })

  let port = -1
  for (let i = 0; i < PORT_TRIES; i++) {
    if (await listen(server, basePort + i)) { port = basePort + i; break }
  }
  if (port < 0) {
    unsubscribe()
    throw new Error(`no free port in ${basePort}..${basePort + PORT_TRIES - 1}`)
  }

  server.on('error', (e) => process.stderr.write(`crier: http server error: ${e.message}\n`))
  await writeJsonAtomic(daemonFile, { port, pid: process.pid, protocolVersion: PROTOCOL_VERSION, localToken }, 0o600)
  const sweeper = setInterval(() => { void store.sweep() }, SWEEP_MS)
  sweeper.unref()

  const handle: DaemonHandle = {
    port,
    localToken,
    close() {
      closing ??= (async () => {
        clearInterval(sweeper)
        for (const { timer } of postImages.values()) clearTimeout(timer)
        postImages.clear()
        unsubscribe()
        for (const ws of sockets) ws.close(1001, 'shutting down')
        await new Promise<void>((r) => setTimeout(r, 20))
        for (const ws of sockets) ws.terminate()
        await new Promise<void>((r) => wss.close(() => r()))
        await new Promise<void>((r) => server.close(() => r()))
        await store.flush()
        try {
          const cur = JSON.parse(await fs.promises.readFile(daemonFile, 'utf8'))
          if (cur?.pid === process.pid && cur?.localToken === localToken) await fs.promises.rm(daemonFile, { force: true })
        } catch { /* already gone */ }
      })().finally(markClosed)
      return closing
    },
    closed,
  }
  return handle
}
