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

describe('images', () => {
  const xhs = { channel: 'xiaohongshu', kind: 'original', body: 'b', title: 't' }
  it('accepts 1..9 absolute png/jpg/jpeg/webp paths on xiaohongshu', () => {
    const r = validateTaskInput({ ...xhs, images: ['/a/1.png', '/a/2.JPG', '/a/3.jpeg', 'C:\\pics\\4.webp'] })
    expect(r.ok).toBe(true)
  })
  it('rejects images on other channels', () => {
    const r = validateTaskInput({ channel: 'x', kind: 'original', body: 'b', images: ['/a/1.png'] })
    expect(r).toEqual({ ok: false, reason: 'images are only supported for xiaohongshu' })
  })
  it('rejects relative paths, other formats, empty and more than 9', () => {
    expect(validateTaskInput({ ...xhs, images: ['pics/1.png'] })).toEqual({ ok: false, reason: 'images[0]: must be an absolute path' })
    expect(validateTaskInput({ ...xhs, images: ['/a/1.png', '/a/2.gif'] })).toEqual({ ok: false, reason: 'images[1]: only png, jpg, jpeg or webp' })
    reject({ ...xhs, images: [] })
    reject({ ...xhs, images: Array.from({ length: 10 }, (_, i) => `/a/${i}.png`) })
  })
  it('normalize stores only the image count', () => {
    const now = new Date('2026-12-17T00:00:00Z')
    const v = validateTaskInput({ ...xhs, images: ['/a/1.png', '/a/2.png'] })
    if (!v.ok) throw new Error(v.reason)
    const t = normalizeTaskInput(v.task, now, 'A', 'id1')
    expect(t.imageCount).toBe(2)
    expect('images' in t).toBe(false)
    const plain = validateTaskInput(xhs)
    if (!plain.ok) throw new Error(plain.reason)
    expect(normalizeTaskInput(plain.task, now, 'A', 'id2').imageCount).toBe(0)
  })
})
