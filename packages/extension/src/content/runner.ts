import { t } from '../i18n'
import type { StoredTask } from '@crier/protocol'
import { adapterFor } from '../platforms'
import type { FillOptions, FillResult, PlatformAdapter } from '../platforms/types'

export interface Claimed {
  task: StoredTask | null
  deadline?: number
  /** True when an earlier page load in this tab already filled; then `baseline` is that load's baseline. */
  filled?: boolean
  baseline?: string[]
}

export interface RunnerDeps {
  claim(): Promise<Claimed>
  /** Tell the background this tab has been filled (or copied), with the links seen right after. */
  markFilled(baseline: string[]): Promise<void>
  report(url: string): Promise<boolean>
  copy(text: string): Promise<void>
  /** Image `index` of this tab's task, from the daemon via the background; null on failure. */
  image(index: number): Promise<{ mime: string; chunks: string[] } | null>
  toast(message: string): void
  doc: Document
  now(): number
  sleep(ms: number): Promise<void>
}

export type RunResult = 'idle' | 'filled' | 'reported' | 'timeout' | 'error'

const WAIT_INPUT_MS = 15_000
const RETRY_MS = 500
const POLL_MS = 2000

const NOT_FILLED: FillResult = { filled: false, missingTitle: false }

async function tryFill(adapter: PlatformAdapter, task: StoredTask, doc: Document, opts: FillOptions): Promise<FillResult> {
  try {
    return await adapter.fill(task, doc, opts)
  } catch {
    return NOT_FILLED
  }
}

/** First page load in a bound tab: fill (or copy) and tell the user. Returns the baseline taken right after. */
async function fillOnce(d: RunnerDeps, adapter: PlatformAdapter, task: StoredTask, deadline: number): Promise<Set<string>> {
  let filled = false
  let missingTitle = false
  if (!adapter.copyOnly) {
    let opts: FillOptions = {}
    let hinted = false
    if (adapter.prepare) {
      let ok = false
      try {
        const { ok: prepared, ...rest } = await adapter.prepare(task, { doc: d.doc, image: d.image, toast: d.toast, now: d.now, sleep: d.sleep })
        ok = prepared
        if (ok) opts = rest
      } catch {
        ok = false
      }
      if (!ok && adapter.prepareFailHint) {
        d.toast(t(adapter.prepareFailHint))
        hinted = true
      }
    }
    const start = d.now()
    const waitMs = adapter.waitHint ? Infinity : WAIT_INPUT_MS
    for (;;) {
      const r = await tryFill(adapter, task, d.doc, opts)
      if (r.filled) {
        filled = true
        missingTitle = r.missingTitle
        break
      }
      if (adapter.waitHint && !hinted) {
        d.toast(t(adapter.waitHint))
        hinted = true
      }
      if (d.now() - start >= waitMs || d.now() >= deadline) break
      await d.sleep(RETRY_MS)
    }
  }

  if (filled) {
    d.toast(t('filled') + (missingTitle ? ' ' + t('missingTitle') : ''))
  } else {
    try {
      await d.copy(task.body)
      d.toast(t('copied'))
    } catch {
      // Copy-only drafts were already copied by the side panel click; the page has no gesture to copy again.
      d.toast(t(adapter.copyOnly ? 'pasteFromPanel' : 'copyFailed'))
    }
  }

  const baseline = adapter.baselineLinks(d.doc)
  try {
    await d.markFilled([...baseline])
  } catch {
    // background unreachable: detection still works for this page load
  }
  return baseline
}

async function run(d: RunnerDeps): Promise<RunResult> {
  const claimed = await d.claim()
  const task = claimed.task
  if (!task) return 'idle'
  const deadline = claimed.deadline ?? Infinity
  const adapter = adapterFor(task.channel)

  const baseline = claimed.filled ? new Set(claimed.baseline ?? []) : await fillOnce(d, adapter, task, deadline)

  while (d.now() < deadline) {
    const url = adapter.detectPublished(task, d.doc, baseline)
    if (url && (await d.report(url))) {
      d.toast(t('reported'))
      return 'reported'
    }
    await d.sleep(POLL_MS)
  }
  return 'timeout'
}

/** Never rejects: the content script entrypoint fires and forgets. */
export async function runOnPage(d: RunnerDeps): Promise<RunResult> {
  try {
    return await run(d)
  } catch {
    return 'error'
  }
}
