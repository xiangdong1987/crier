import type { StoredTask } from '@crier/protocol'

export interface FillResult {
  filled: boolean
  missingTitle: boolean
}

/** Options a successful `prepare` hands to `fill`. */
export interface FillOptions {
  /** The page pre-filled the body with this text; replace it if it is still exactly that. */
  replaceBody?: string
}

export interface PrepareCtx {
  doc: Document
  /** Image `index` of the task from the daemon, base64 pieces in order; null when it could not be fetched. */
  image(index: number): Promise<{ mime: string; chunks: string[] } | null>
  toast(message: string): void
  now(): number
  sleep(ms: number): Promise<void>
}

export interface PrepareResult extends FillOptions {
  ok: boolean
}

export interface PlatformAdapter {
  /** No automation for this channel: the runner copies the text immediately. */
  readonly copyOnly?: boolean
  /** The page shows its inputs only after a user step: the runner toasts this i18n key and waits (no 15 s cap) instead of copying. */
  readonly waitHint?: string
  /** i18n key toasted when `prepare` fails (shown instead of `waitHint`). */
  readonly prepareFailHint?: string
  matches(url: string): boolean
  buildTarget(task: StoredTask): string
  /** Run before the fill loop on a freshly opened page (e.g. add images). A failure falls back to `waitHint`. */
  prepare?(task: StoredTask, ctx: PrepareCtx): Promise<PrepareResult>
  fill(task: StoredTask, doc: Document, opts?: FillOptions): Promise<FillResult>
  /** Links already visible on the page; captured by the runner right after fill. */
  baselineLinks(doc: Document): Set<string>
  /** One check per call (the caller polls). A candidate present in baseline is never returned. */
  detectPublished(task: StoredTask, doc: Document, baseline: ReadonlySet<string>): string | null
}
