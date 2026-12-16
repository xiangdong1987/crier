import { describe, expect, it } from 'vitest'
import { badgeText, newPendingIds, splitTasks, type Task } from './task'

function mk(id: string, status: Task['status']): Task {
  return {
    id, kind: 'reply', channel: 'x', body: 'hello', title: null, community: null,
    sourceUrl: null, sourceSummary: null, status,
    expiresAt: '2030-01-01T00:00:00Z', openedAt: null,
    channelEnabled: true, dashboardUrl: null,
  }
}

describe('splitTasks', () => {
  it('puts pending in pending, opened and not_found in awaitingLink', () => {
    const r = splitTasks([mk('a', 'pending'), mk('b', 'opened'), mk('c', 'not_found'), mk('d', 'pending')])
    expect(r.pending.map((t) => t.id)).toEqual(['a', 'd'])
    expect(r.awaitingLink.map((t) => t.id)).toEqual(['b', 'c'])
  })
})

describe('newPendingIds', () => {
  it('returns only pending ids not yet seen', () => {
    const tasks = [mk('a', 'pending'), mk('b', 'pending'), mk('c', 'opened')]
    expect(newPendingIds(tasks, new Set(['a']))).toEqual(['b'])
  })
})

describe('badgeText', () => {
  it('formats the badge', () => {
    expect(badgeText(0, false)).toBe('')
    expect(badgeText(3, false)).toBe('3')
    expect(badgeText(3, true)).toBe('!')
    expect(badgeText(120, false)).toBe('99+')
  })
})
