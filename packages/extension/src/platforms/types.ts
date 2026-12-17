import type { StoredTask } from '@crier/protocol'

export interface FillResult {
  filled: boolean
  missingTitle: boolean
}

export interface PlatformAdapter {
  /** No automation for this channel: the runner copies the text immediately. */
  readonly copyOnly?: boolean
  /** The page shows its inputs only after a user step: the runner toasts this i18n key and waits (no 15 s cap) instead of copying. */
  readonly waitHint?: string
  matches(url: string): boolean
  buildTarget(task: StoredTask): string
  fill(task: StoredTask, doc: Document): Promise<FillResult>
  /** Links already visible on the page; captured by the runner right after fill. */
  baselineLinks(doc: Document): Set<string>
  /** One check per call (the caller polls). A candidate present in baseline is never returned. */
  detectPublished(task: StoredTask, doc: Document, baseline: ReadonlySet<string>): string | null
}
