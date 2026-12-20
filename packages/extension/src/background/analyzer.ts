import { FEATURE_ANALYZE_POST } from '@crier/protocol/limits'
import { t } from '../i18n'
import type { DraftDone } from '../connection/client'
import type { ToastKind } from '../content/toast'
import type { ReplyTarget } from './replyMenu'

export interface AnalyzerDeps {
  /** Whether the daemon connection is up (an offline daemon is not an old daemon). */
  connected(): boolean
  supports(feature: string): boolean
  analyzePost(req: ReplyTarget & { id: string }): Promise<{ ok: true } | { ok: false; error: string }>
  /** The post under the last right-click in that tab, with its counts; rejects when the tab has no content script. */
  getTarget(tabId: number): Promise<ReplyTarget | null>
  toast(tabId: number, text: string, kind?: ToastKind): Promise<void>
  /** Open a URL in a background tab; the tab id, if the browser gives one. */
  openTab(url: string): Promise<number | undefined>
  /** Resolve true once the tab finished loading, false after timeoutMs. */
  waitLoaded(tabId: number, timeoutMs: number): Promise<boolean>
  /** The post with that id on the tab's page; null until rendered; rejects until the content script is injected. */
  readStatus(tabId: number, statusId: string): Promise<ReplyTarget | null>
  closeTab(tabId: number): Promise<void>
  /** Run fn after ms; returns a cancel function. */
  setTimer(fn: () => void, ms: number): () => void
  newId(): string
}

/** `note`: the analysis note's path inside the notes folder; a failure may still carry one (the merge failed). */
export type AnalyzeResult = { ok: true; note: string } | { ok: false; error: 'update' | 'bad_link' | 'not_found' | string; note?: string }

/** Longer than the daemon's two AI calls (150 s each). */
const PENDING_MS = 320_000
const RETRY_MS = 500
/** For the page load, then for retries until X has rendered the post. */
const BUDGET_MS = 30_000

/** The post id of an x.com or twitter.com post link, or null. */
export function statusIdOf(link: string): string | null {
  let u: URL
  try { u = new URL(link.trim()) } catch { return null }
  if (!/^https?:$/.test(u.protocol) || !/(^|\.)(x|twitter)\.com$/.test(u.hostname)) return null
  return u.pathname.match(/^\/[^/]+\/status\/(\d+)/)?.[1] ?? null
}

/** "Learn from this post": the daemon takes a post apart into the notes folder, from a right-click or a pasted link. */
export function createAnalyzer(d: AnalyzerDeps) {
  /** Request id -> settle function of the analysis waiting for it. */
  const waiting = new Map<string, (r: AnalyzeResult) => void>()

  const tooOld = () => d.connected() && !d.supports(FEATURE_ANALYZE_POST)

  function analyze(post: ReplyTarget): Promise<AnalyzeResult> {
    if (tooOld()) return Promise.resolve({ ok: false, error: 'update' })
    const id = d.newId()
    return new Promise<AnalyzeResult>((resolve) => {
      const cancel = d.setTimer(() => settle({ ok: false, error: 'no answer from the local AI' }), PENDING_MS)
      function settle(r: AnalyzeResult) {
        if (!waiting.delete(id)) return
        cancel()
        resolve(r)
      }
      waiting.set(id, settle)
      d.analyzePost({ id, ...post })
        .catch((e: unknown) => ({ ok: false as const, error: String(e) }))
        .then((r) => { if (!r.ok) settle({ ok: false, error: r.error }) })
    })
  }

  function onDone(m: DraftDone): void {
    const settle = waiting.get(m.id)
    if (!settle) return
    if (m.ok && m.note) settle({ ok: true, note: m.note })
    else settle({ ok: false, error: m.error ?? 'unknown error', ...(m.note ? { note: m.note } : {}) })
  }

  const sleep = (ms: number) => new Promise<void>((r) => { d.setTimer(r, ms) })

  async function fromLink(link: string): Promise<AnalyzeResult> {
    const statusId = statusIdOf(link)
    if (!statusId) return { ok: false, error: 'bad_link' }
    if (tooOld()) return { ok: false, error: 'update' }
    const url = new URL(link.trim())
    let tabId: number | undefined
    try {
      tabId = await d.openTab(`https://x.com${url.pathname.match(/^\/[^/]+\/status\/\d+/)![0]}`)
    } catch {
      return { ok: false, error: 'could not open X' }
    }
    if (tabId === undefined) return { ok: false, error: 'could not open X' }
    let post: ReplyTarget | null = null
    try {
      await d.waitLoaded(tabId, BUDGET_MS).catch(() => false)
      for (let i = 0; i < BUDGET_MS / RETRY_MS && !post; i++) {
        post = await d.readStatus(tabId, statusId).catch(() => null)
        if (!post) await sleep(RETRY_MS)
      }
    } finally {
      await d.closeTab(tabId).catch(() => {})
    }
    return post ? analyze(post) : { ok: false, error: 'not_found' }
  }

  async function onMenu(tabId: number): Promise<void> {
    let target: ReplyTarget | null
    try {
      target = await d.getTarget(tabId)
    } catch {
      await d.toast(tabId, t('replyReload'))
      return
    }
    if (!target) { await d.toast(tabId, t('analyzeNoPost')); return }
    if (tooOld()) { await d.toast(tabId, t('composeUpdate')); return }
    await d.toast(tabId, t('analyzing'), 'busy')
    const r = await analyze(target)
    if (r.ok) await d.toast(tabId, t('analyzeSaved', { note: r.note }), 'ok')
    else await d.toast(tabId, t('analyzeFailed', { msg: r.error === 'update' ? t('composeUpdate') : r.error }))
  }

  return { analyze, fromLink, onMenu, onDone }
}
