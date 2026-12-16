import { t } from '../i18n'
import type { Task } from '../core/task'
import { adapterFor } from '../platforms'

export interface RunnerDeps {
  claim(): Promise<{ task: Task | null; deadline?: number }>
  report(url: string): Promise<boolean>
  copy(text: string): Promise<void>
  toast(message: string): void
  doc: Document
  now(): number
  sleep(ms: number): Promise<void>
}

export type RunResult = 'idle' | 'filled' | 'reported' | 'timeout'

const WAIT_INPUT_MS = 15_000
const RETRY_MS = 500
const POLL_MS = 2000

export async function runOnPage(d: RunnerDeps): Promise<RunResult> {
  const claimed = await d.claim()
  const task = claimed.task
  if (!task) return 'idle'
  const deadline = claimed.deadline ?? Infinity
  const adapter = adapterFor(task.channel)

  let filled = false
  let missingTitle = false
  if (!adapter.copyOnly) {
    const start = d.now()
    for (;;) {
      const r = await adapter.fill(task, d.doc)
      if (r.filled) {
        filled = true
        missingTitle = r.missingTitle
        break
      }
      if (d.now() - start >= WAIT_INPUT_MS || d.now() >= deadline) break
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
      d.toast(t('copyFailed'))
    }
  }

  const baseline = adapter.baselineLinks(d.doc)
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
