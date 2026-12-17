import type { StoredTask } from '@crier/protocol'

/** A complete StoredTask for tests; override what the test cares about. */
export function mkTask(over: Partial<StoredTask> = {}): StoredTask {
  return {
    id: 't1', agent: 'Claude Code', channel: 'x', kind: 'original', body: 'hello', title: null, community: null,
    sourceUrl: null, sourceSummary: null, reason: null, externalId: null, status: 'pending',
    createdAt: '2026-12-16T00:00:00.000Z', updatedAt: '2026-12-16T00:00:00.000Z', expiresAt: '2030-01-01T00:00:00.000Z',
    postedUrl: null, postedAt: null, finalBody: null, finalTitle: null, skipReason: null, imageCount: 0,
    ...over,
  }
}
