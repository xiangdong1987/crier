import { describe, expect, it } from 'vitest'
import { canTransition, normalizeTaskInput, titleRequired, toResult, validateTaskInput, type TaskStatus } from './task.ts'

const reject = (raw: unknown) => {
  const r = validateTaskInput(raw)
  expect(r.ok).toBe(false)
  if (!r.ok) expect(r.reason.length).toBeGreaterThan(0)
}

describe('validateTaskInput', () => {
  it('accepts an X reply', () => {
    const r = validateTaskInput({ channel: 'x', kind: 'reply', body: 'hi', sourceUrl: 'https://x.com/a/status/1' })
    expect(r.ok).toBe(true)
  })
  it('accepts a Reddit original', () => {
    const r = validateTaskInput({ channel: 'reddit', kind: 'original', body: 'b', title: 't', community: 'r/webdev' })
    expect(r.ok && r.task.community).toBe('webdev')
  })
  it('accepts a Xiaohongshu original', () => {
    expect(validateTaskInput({ channel: 'xiaohongshu', kind: 'original', body: 'b', title: 't' }).ok).toBe(true)
  })
  it('rejects reply without sourceUrl', () => reject({ channel: 'x', kind: 'reply', body: 'hi' }))
  it('rejects Reddit original without title', () => reject({ channel: 'reddit', kind: 'original', body: 'b', community: 'x' }))
  it('rejects Reddit original without community', () => reject({ channel: 'reddit', kind: 'original', body: 'b', title: 't' }))
  it('rejects xiaohongshu original without title', () => reject({ channel: 'xiaohongshu', kind: 'original', body: 'b' }))
  it('rejects v2ex original without title', () => reject({ channel: 'v2ex', kind: 'original', body: 'b' }))
  it('rejects empty body', () => reject({ channel: 'x', kind: 'original', body: '   ' }))
  it('rejects overlong body and title', () => {
    reject({ channel: 'x', kind: 'original', body: 'a'.repeat(10_001) })
    reject({ channel: 'reddit', kind: 'original', body: 'b', title: 'a'.repeat(301), community: 'c' })
  })
  it('rejects non-http sourceUrl', () => reject({ channel: 'x', kind: 'reply', body: 'b', sourceUrl: 'javascript:alert(1)' }))
  it('rejects bad expiresAt and unknown channel', () => {
    reject({ channel: 'x', kind: 'original', body: 'b', expiresAt: 'tomorrow' })
    reject({ channel: 'mastodon', kind: 'original', body: 'b' })
    reject('nope')
  })
  it.each([['r/webdev', 'webdev'], ['/r/webdev', 'webdev'], ['webdev/', 'webdev'], ['/r/webdev/', 'webdev']])(
    'normalizes community %s', (inp, out) => {
      const r = validateTaskInput({ channel: 'reddit', kind: 'original', body: 'b', title: 't', community: inp })
      expect(r.ok && r.task.community).toBe(out)
    })
})

describe('canTransition', () => {
  it.each([
    ['pending', 'opened'], ['pending', 'skipped'], ['opened', 'posted'], ['opened', 'skipped'],
    ['pending', 'expired'], ['opened', 'expired'], ['pending', 'cancelled'], ['opened', 'cancelled'],
  ] as [TaskStatus, TaskStatus][])('allows %s -> %s', (a, b) => expect(canTransition(a, b)).toBe(true))
  it.each([
    ['posted', 'opened'], ['skipped', 'posted'], ['cancelled', 'opened'],
    ['pending', 'posted'], ['expired', 'pending'], ['posted', 'posted'],
  ] as [TaskStatus, TaskStatus][])('forbids %s -> %s', (a, b) => expect(canTransition(a, b)).toBe(false))
})

describe('normalizeTaskInput / toResult', () => {
  const now = new Date('2026-12-16T00:00:00.000Z')
  it('fills defaults with nulls and 48h/7d expiry', () => {
    const reply = validateTaskInput({ channel: 'x', kind: 'reply', body: 'b', sourceUrl: 'https://a.io/1' })
    const t = normalizeTaskInput((reply as any).task, now, 'Claude Code', 'id1')
    expect(t).toMatchObject({ id: 'id1', agent: 'Claude Code', status: 'pending', title: null, community: null,
      externalId: null, reason: null, sourceSummary: null, postedUrl: null, finalBody: null, finalTitle: null, skipReason: null,
      createdAt: now.toISOString(), updatedAt: now.toISOString(), expiresAt: '2026-12-18T00:00:00.000Z' })
    const orig = validateTaskInput({ channel: 'x', kind: 'original', body: 'b', externalId: 'e' })
    const o = normalizeTaskInput((orig as any).task, now, 'a', 'id2')
    expect(o.expiresAt).toBe('2026-12-23T00:00:00.000Z')
    expect(toResult(o)).toEqual({ id: 'id2', externalId: 'e', status: 'pending', postedUrl: null, postedAt: null,
      finalBody: null, finalTitle: null, skipReason: null, updatedAt: now.toISOString() })
  })
  it('rejects overlong sourceSummary/reason', () => {
    reject({ channel: 'x', kind: 'original', body: 'b', reason: 'a'.repeat(2001) })
    reject({ channel: 'x', kind: 'original', body: 'b', sourceSummary: 'a'.repeat(2001) })
  })
  it('rejects an expiresAt in the past when now is given', () => {
    const r = validateTaskInput({ channel: 'x', kind: 'original', body: 'b', expiresAt: '2026-12-15T23:59:59Z' }, now)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toMatch(/expiresAt/)
    expect(validateTaskInput({ channel: 'x', kind: 'original', body: 'b', expiresAt: '2026-12-16T01:00:00+08:00' }, now).ok).toBe(false)
    expect(validateTaskInput({ channel: 'x', kind: 'original', body: 'b', expiresAt: '2026-12-16T00:00:01Z' }, now).ok).toBe(true)
  })
  it('titleRequired matches the push rules', () => {
    expect(titleRequired('reddit', 'original')).toBe(true)
    expect(titleRequired('xiaohongshu', 'original')).toBe(true)
    expect(titleRequired('v2ex', 'original')).toBe(true)
    expect(titleRequired('x', 'original')).toBe(false)
    expect(titleRequired('reddit', 'reply')).toBe(false)
  })
  it('keeps explicit expiresAt (normalized)', () => {
    const r = validateTaskInput({ channel: 'x', kind: 'original', body: 'b', expiresAt: '2027-01-01T00:00:00Z' })
    expect(normalizeTaskInput((r as any).task, now, 'a', 'i').expiresAt).toBe('2027-01-01T00:00:00.000Z')
  })
})
