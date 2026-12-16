import type { StoredTask } from '@crier/protocol'
import type { PlatformAdapter } from '../types'

const ORIGINAL_TARGETS: Record<string, string> = {
  v2ex: 'https://www.v2ex.com/new',
  hn: 'https://news.ycombinator.com/submit',
}

const HOSTS = Object.values(ORIGINAL_TARGETS).map((u) => new URL(u).hostname)

/** Channels without automation: open the page; the page script offers copy. */
export const copyOnlyAdapter: PlatformAdapter = {
  copyOnly: true,
  matches(url) {
    try {
      return HOSTS.includes(new URL(url).hostname)
    } catch {
      return false
    }
  },
  buildTarget(task: StoredTask) {
    if (task.kind === 'reply') return task.sourceUrl ?? ORIGINAL_TARGETS[task.channel] ?? ''
    return ORIGINAL_TARGETS[task.channel] ?? task.sourceUrl ?? ''
  },
  fill: async () => ({ filled: false, missingTitle: false }),
  baselineLinks: () => new Set(),
  detectPublished: () => null,
}
