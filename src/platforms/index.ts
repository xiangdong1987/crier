import type { Channel, Task } from '../core/task'
import type { PlatformAdapter } from './types'
import { xAdapter } from './x/adapter'

// Placeholder copy-only adapter; replaced by the real adapters in a later task.
const copyOnly: PlatformAdapter = {
  matches: () => false,
  buildTarget: (task: Task) => task.sourceUrl ?? '',
  fill: async () => ({ filled: false, missingTitle: false }),
  baselineLinks: () => new Set(),
  detectPublished: () => null,
}

export function adapterFor(channel: Channel): PlatformAdapter {
  return channel === 'x' ? xAdapter : copyOnly
}
