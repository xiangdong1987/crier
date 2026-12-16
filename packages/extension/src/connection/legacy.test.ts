import { describe, expect, it } from 'vitest'
import type { StoredTask } from '@crier/protocol'
import { toLegacyTasks } from './legacy'

const stored = (id: string, status: StoredTask['status'], over: Partial<StoredTask> = {}): StoredTask => ({
  id, agent: 'a', channel: 'reddit', kind: 'original', body: 'b', title: 'T', community: 'webdev',
  sourceUrl: null, sourceSummary: 's', reason: 'r', externalId: null, status,
  createdAt: '2026-12-16T00:00:00.000Z', updatedAt: '2026-12-16T01:00:00.000Z', expiresAt: '2030-01-01T00:00:00.000Z',
  postedUrl: null, postedAt: null, finalBody: null, finalTitle: null, skipReason: null, ...over,
})

describe('toLegacyTasks', () => {
  it('keeps pending and opened tasks only, in v1 shape', () => {
    const r = toLegacyTasks([
      stored('p', 'pending'), stored('o', 'opened'), stored('x', 'posted'),
      stored('s', 'skipped'), stored('e', 'expired'), stored('c', 'cancelled'),
    ])
    expect(r.map((t) => t.id)).toEqual(['p', 'o'])
    expect(r[0]).toEqual({
      id: 'p', kind: 'original', channel: 'reddit', body: 'b', title: 'T', community: 'webdev', sourceUrl: null,
      sourceSummary: 's', status: 'pending', expiresAt: '2030-01-01T00:00:00.000Z', openedAt: null,
      channelEnabled: true, dashboardUrl: null,
    })
    expect(r[1].openedAt).toBe('2026-12-16T01:00:00.000Z')
  })
})
