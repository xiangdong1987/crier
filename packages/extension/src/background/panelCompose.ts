import { FEATURE_DRAFT_POST } from '@crier/protocol/limits'
import type { DraftDone } from '../connection/client'

export interface ComposeImage { name: string; type: string; data: string }

export interface PanelComposeDeps {
  /** Whether the daemon connection is up (an offline daemon is not an old daemon). */
  connected(): boolean
  supports(feature: string): boolean
  draftPost(req: { id: string; notes: string; images: string[] }): Promise<{ ok: true } | { ok: false; error: string }>
  /** Open a URL in a new tab; the tab id, if the browser gives one. */
  openTab(url: string): Promise<number | undefined>
  /** Resolve true once the tab finished loading, false after timeoutMs (also true if it already had). */
  waitLoaded(tabId: number, timeoutMs: number): Promise<boolean>
  /** Ask that tab's content script to fill X's composer. Rejects until the script is injected. */
  load(tabId: number, req: { text: string; images: ComposeImage[] }): Promise<true | 'copied' | false>
  /** Run fn after ms; returns a cancel function. */
  setTimer(fn: () => void, ms: number): () => void
  newId(): string
}

export type PanelDraftResult = { ok: true; body: string } | { ok: false; error: 'empty' | 'update' | string }
/** filled: X is filled in. copied: the content script copied the text. opened: tab open, nothing filled or copied. */
export type PanelOpenResult =
  | { ok: true; result: 'filled' | 'copied' | 'opened' }
  | { ok: false; error: string }

/** Same expiry as the right-click composer: longer than the daemon's 90 s generation timeout. */
const PENDING_MS = 100_000
const RETRY_MS = 500
/** 30 s budget, for the page load and then for retries while the fresh X tab has no content script yet. */
const BUDGET_MS = 30_000
const RETRY_TRIES = BUDGET_MS / RETRY_MS
const COMPOSE_URL = 'https://x.com/compose/post'

/** The side panel's X composer: draft a post with the local AI, then open X with it filled in. */
export function createPanelCompose(d: PanelComposeDeps) {
  /** Request id -> settle function of the draft waiting for it. */
  const waiting = new Map<string, (r: PanelDraftResult) => void>()

  async function draft(req: { notes: string; images: string[] }): Promise<PanelDraftResult> {
    if (!req.notes.trim() && req.images.length === 0) return { ok: false, error: 'empty' }
    if (d.connected() && !d.supports(FEATURE_DRAFT_POST)) return { ok: false, error: 'update' }
    const id = d.newId()
    return new Promise<PanelDraftResult>((resolve) => {
      const cancel = d.setTimer(() => settle({ ok: false, error: 'no answer from the local AI' }), PENDING_MS)
      function settle(r: PanelDraftResult) {
        if (!waiting.delete(id)) return
        cancel()
        resolve(r)
      }
      waiting.set(id, settle)
      d.draftPost({ id, notes: req.notes, images: req.images })
        .catch((e: unknown) => ({ ok: false as const, error: String(e) }))
        .then((r) => { if (!r.ok) settle({ ok: false, error: r.error }) })
    })
  }

  function onDone(m: DraftDone): void {
    const settle = waiting.get(m.id)
    if (!settle) return
    if (m.ok && m.body) settle({ ok: true, body: m.body })
    else settle({ ok: false, error: m.error ?? 'unknown error' })
  }

  const sleep = (ms: number) => new Promise<void>((r) => { d.setTimer(r, ms) })

  async function open(req: { text: string; images: ComposeImage[] }): Promise<PanelOpenResult> {
    const fail: PanelOpenResult = { ok: false, error: 'could not open X' }
    let tabId: number | undefined
    try {
      tabId = await d.openTab(COMPOSE_URL)
    } catch {
      return fail
    }
    if (tabId === undefined) return fail
    // A slow X tab is not a failure: wait for it, then retry until the content script answers.
    await d.waitLoaded(tabId, BUDGET_MS).catch(() => false)
    for (let i = 0; i < RETRY_TRIES; i++) {
      try {
        const r = await d.load(tabId, req)
        if (r === true) return { ok: true, result: 'filled' }
        if (r === 'copied') return { ok: true, result: 'copied' }
        return { ok: true, result: 'opened' }
      } catch {
        await sleep(RETRY_MS)
      }
    }
    return { ok: true, result: 'opened' }
  }

  return { draft, onDone, open }
}
