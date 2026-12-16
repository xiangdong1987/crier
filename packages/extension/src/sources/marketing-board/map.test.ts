import { describe, expect, it } from 'vitest'
import { mapPost, type BoardPost } from './map'

const base: BoardPost = {
  id: 'p1',
  kind: 'REPLY',
  channel: 'x',
  sourceUrl: 'https://x.com/a/status/1',
  sourceSummary: 'sum',
  draftText: 'draft',
  finalText: null,
  title: 'T',
  community: 'r/test',
  status: 'PENDING',
  expiresAt: '2026-12-20T00:00:00Z',
  publishClickedAt: null,
}
const channels = [{ channel: 'x', publishEnabled: true }]
const dash = 'https://board.example.com'

describe('mapPost', () => {
  it('maps statuses', () => {
    expect(mapPost(base, channels, dash)?.status).toBe('pending')
    expect(mapPost({ ...base, status: 'PUBLISH_CLICKED' }, channels, dash)?.status).toBe('opened')
    expect(mapPost({ ...base, status: 'NOT_FOUND' }, channels, dash)?.status).toBe('not_found')
    for (const s of ['PUBLISHED', 'REJECTED', 'EXPIRED']) {
      expect(mapPost({ ...base, status: s }, channels, dash)).toBeNull()
    }
  })

  it('body prefers finalText, kind lowercased, dashboardUrl', () => {
    const t = mapPost({ ...base, finalText: 'final' }, channels, dash)!
    expect(t.body).toBe('final')
    expect(mapPost(base, channels, dash)!.body).toBe('draft')
    expect(t.kind).toBe('reply')
    expect(mapPost({ ...base, kind: 'ORIGINAL' }, channels, dash)!.kind).toBe('original')
    expect(t.dashboardUrl).toBe('https://board.example.com/marketing')
  })

  it('missing title/community map to null', () => {
    const { title: _t, community: _c, ...old } = base
    const t = mapPost(old as BoardPost, channels, dash)!
    expect(t.title).toBeNull()
    expect(t.community).toBeNull()
  })

  it('channelEnabled follows channel list, false when missing', () => {
    expect(mapPost(base, [{ channel: 'x', publishEnabled: false }], dash)!.channelEnabled).toBe(false)
    expect(mapPost(base, [], dash)!.channelEnabled).toBe(false)
    expect(mapPost(base, channels, dash)!.channelEnabled).toBe(true)
  })

  it('openedAt from publishClickedAt', () => {
    expect(mapPost({ ...base, publishClickedAt: '2026-12-16T10:00:00Z' }, channels, dash)!.openedAt).toBe(
      '2026-12-16T10:00:00Z',
    )
  })
})
