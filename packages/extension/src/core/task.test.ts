import { describe, expect, it } from 'vitest'
import { badgeText, newPendingIds, splitTasks, todayPostedCount } from './task'
import { mkTask } from './testing'

// Local noon, so "today" is unambiguous in any timezone.
const NOW = new Date(2026, 11, 16, 12, 0, 0).getTime()
const at = (d: number, h: number) => new Date(2026, 11, d, h, 0, 0).toISOString()

describe('splitTasks', () => {
  it('sorts pending by expiresAt ascending and opened by updatedAt descending', () => {
    const r = splitTasks([
      mkTask({ id: 'p2', expiresAt: at(20, 1) }),
      mkTask({ id: 'p1', expiresAt: at(18, 1) }),
      mkTask({ id: 'o1', status: 'opened', updatedAt: at(16, 8) }),
      mkTask({ id: 'o2', status: 'opened', updatedAt: at(16, 10) }),
    ], NOW)
    expect(r.pending.map((t) => t.id)).toEqual(['p1', 'p2'])
    expect(r.opened.map((t) => t.id)).toEqual(['o2', 'o1'])
    expect(r.recent).toEqual([])
  })
  it('recent holds terminal tasks updated today, newest first, at most 10', () => {
    const terminal = (['posted', 'skipped', 'expired', 'cancelled'] as const).map((status, i) =>
      mkTask({ id: status, status, updatedAt: at(16, 1 + i) }))
    const old = mkTask({ id: 'old', status: 'posted', updatedAt: at(15, 23) })
    const r = splitTasks([...terminal, old], NOW)
    expect(r.recent.map((t) => t.id)).toEqual(['cancelled', 'expired', 'skipped', 'posted'])
    const many = Array.from({ length: 12 }, (_, i) => mkTask({ id: `m${i}`, status: 'posted', updatedAt: at(16, i) }))
    const m = splitTasks(many, NOW).recent
    expect(m).toHaveLength(10)
    expect(m[0].id).toBe('m11')
  })
})

describe('todayPostedCount', () => {
  it('counts tasks posted today in local time', () => {
    const tasks = [
      mkTask({ id: 'a', status: 'posted', postedAt: at(16, 9), updatedAt: at(16, 9) }),
      mkTask({ id: 'b', status: 'posted', postedAt: at(15, 23), updatedAt: at(15, 23) }),
      mkTask({ id: 'c', status: 'skipped', updatedAt: at(16, 9) }),
      mkTask({ id: 'd', status: 'posted', postedAt: null, updatedAt: at(16, 10) }),
    ]
    expect(todayPostedCount(tasks, NOW)).toBe(2)
  })
})

describe('newPendingIds', () => {
  it('returns only pending ids not yet seen', () => {
    const tasks = [mkTask({ id: 'a' }), mkTask({ id: 'b' }), mkTask({ id: 'c', status: 'opened' })]
    expect(newPendingIds(tasks, new Set(['a']))).toEqual(['b'])
  })
})

describe('badgeText', () => {
  it('formats the badge', () => {
    expect(badgeText(0)).toBe('')
    expect(badgeText(3)).toBe('3')
    expect(badgeText(120)).toBe('99+')
  })
})
