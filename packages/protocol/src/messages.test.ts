import { describe, expect, it } from 'vitest'
import { DaemonToExtSchema, ExtToDaemonSchema, PROTOCOL_VERSION, POST_IMAGE_MAX_B64, FEATURE_ANALYZE_POST } from './index.ts'

describe('message schemas', () => {
  it('parses every ext->daemon message', () => {
    for (const m of [
      { type: 'hello', key: 'k' }, { type: 'pair', code: '123456', extensionId: 'abc' },
      { type: 'open', id: '1' }, { type: 'skip', id: '1' }, { type: 'skip', id: '1', reason: 'no' },
      { type: 'edit', id: '1', body: 'b' }, { type: 'edit', id: '1', body: 'b', title: null },
      { type: 'posted', id: '1', url: 'https://x.com/a/status/1' },
      { type: 'image', id: '1', index: 0 },
      { type: 'draft_reply', id: 'r1', channel: 'x', sourceUrl: 'https://x.com/a/status/1', author: 'a', text: 'hello' },
    ]) expect(ExtToDaemonSchema.safeParse(m).success).toBe(true)
  })
  it('parses every daemon->ext message', () => {
    const task = { id: '1', agent: 'a', channel: 'x', kind: 'original', body: 'b', title: null, community: null, sourceUrl: null,
      sourceSummary: null, reason: null, externalId: null, status: 'pending', createdAt: 'x', updatedAt: 'x', expiresAt: 'x',
      postedUrl: null, postedAt: null, finalBody: null, finalTitle: null, skipReason: null, imageCount: 0 }
    for (const m of [
      { type: 'paired', key: 'k' }, { type: 'welcome', protocolVersion: PROTOCOL_VERSION },
      { type: 'snapshot', tasks: [task] }, { type: 'ping' },
      { type: 'error', code: 'bad_key', message: 'm' }, { type: 'error', code: 'bad_request', message: 'm', status: 'posted' }, { type: 'ack', id: '1', status: 'opened' },
      { type: 'image_chunk', id: '1', index: 0, seq: 0, last: true, mime: 'image/png', data: 'iVBORw0KGgo=' },
      { type: 'draft_accepted', id: 'r1' }, { type: 'draft_done', id: 'r1', ok: true, taskId: 't' }, { type: 'draft_done', id: 'r1', ok: false, error: 'e' },
    ]) expect(DaemonToExtSchema.safeParse(m).success).toBe(true)
  })
  it('rejects bad posted url and bad edit', () => {
    expect(ExtToDaemonSchema.safeParse({ type: 'posted', id: '1', url: 'javascript:alert(1)' }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ type: 'edit', id: '1', body: '  ' }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ type: 'edit', id: '1', body: 'a'.repeat(10001) }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ type: 'edit', id: '1', body: 'b', title: 'a'.repeat(301) }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ type: 'skip', id: '1', reason: 'a'.repeat(2000) }).success).toBe(true)
    expect(ExtToDaemonSchema.safeParse({ type: 'skip', id: '1', reason: 'a'.repeat(2001) }).success).toBe(false)
  })
  it('protocol version is 3 (right-click replies)', () => expect(PROTOCOL_VERSION).toBe(3))
  it('rejects bad draft_reply messages', () => {
    const ok = { type: 'draft_reply', id: 'r1', channel: 'x', sourceUrl: 'https://x.com/a/status/1', author: 'a', text: 'hi' }
    expect(ExtToDaemonSchema.safeParse({ ...ok, sourceUrl: 'javascript:alert(1)' }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ ...ok, channel: 'reddit' }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ ...ok, text: '   ' }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ ...ok, text: 'a'.repeat(5001) }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ ...ok, translatedFrom: '翻译自 日语' }).success).toBe(true)
    expect(ExtToDaemonSchema.safeParse({ ...ok, translatedFrom: 'a'.repeat(101) }).success).toBe(false)
  })
  it('parses analyze_post and a draft_done that names the note', () => {
    const ok = { type: 'analyze_post', id: 'a1', channel: 'x', sourceUrl: 'https://x.com/a/status/1', author: 'a', text: 'hi',
      stats: '479 replies, 14143 likes', translatedFrom: 'Translated from Japanese' }
    expect(ExtToDaemonSchema.safeParse(ok).success).toBe(true)
    expect(ExtToDaemonSchema.safeParse({ ...ok, stats: undefined, translatedFrom: undefined }).success).toBe(true)
    expect(ExtToDaemonSchema.safeParse({ ...ok, text: ' ' }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ ...ok, stats: 'a'.repeat(501) }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ ...ok, sourceUrl: 'javascript:alert(1)' }).success).toBe(false)
    expect(DaemonToExtSchema.parse({ type: 'draft_done', id: 'a1', ok: true, note: '拆解/x.md' })).toMatchObject({ note: '拆解/x.md' })
    expect(FEATURE_ANALYZE_POST).toBe('analyze_post')
  })

  it('rejects bad image messages', () => {
    expect(ExtToDaemonSchema.safeParse({ type: 'image', id: '1', index: -1 }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ type: 'image', id: '1', index: 9 }).success).toBe(false)
    expect(DaemonToExtSchema.safeParse({ type: 'image_chunk', id: '1', index: 0, seq: 0, last: true, mime: 'image/gif', data: 'x' }).success).toBe(false)
  })
  it('rejects unknown type and bad shapes', () => {
    expect(ExtToDaemonSchema.safeParse({ type: 'nope' }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ type: 'open' }).success).toBe(false)
    expect(DaemonToExtSchema.safeParse({ type: 'nope' }).success).toBe(false)
    expect(DaemonToExtSchema.safeParse({ type: 'error', code: 'zzz', message: 'm' }).success).toBe(false)
    expect(DaemonToExtSchema.safeParse({ type: 'ack', id: '1', status: 'bogus' }).success).toBe(false)
  })
})

describe('draft_post messages', () => {
  it('accepts draft_post and draft_post_image', () => {
    expect(ExtToDaemonSchema.safeParse({ type: 'draft_post_image', id: 'a', index: 3, mediaType: 'image/jpeg', data: 'QUJD' }).success).toBe(true)
    expect(ExtToDaemonSchema.safeParse({ type: 'draft_post', id: 'a', channel: 'x', notes: 'ship it', imageCount: 0 }).success).toBe(true)
    expect(ExtToDaemonSchema.safeParse({ type: 'draft_post', id: 'a', channel: 'x', notes: '', imageCount: 2 }).success).toBe(true)
  })
  it('rejects too many images and oversized or wrong-type images', () => {
    expect(ExtToDaemonSchema.safeParse({ type: 'draft_post', id: 'a', channel: 'x', notes: 'x', imageCount: 5 }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ type: 'draft_post_image', id: 'a', index: 4, mediaType: 'image/jpeg', data: 'QQ==' }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ type: 'draft_post_image', id: 'a', index: 0, mediaType: 'image/jpeg', data: 'A'.repeat(POST_IMAGE_MAX_B64 + 1) }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ type: 'draft_post_image', id: 'a', index: 0, mediaType: 'image/png', data: 'QQ==' }).success).toBe(false)
  })
  it('welcome may carry features', () => {
    expect(DaemonToExtSchema.parse({ type: 'welcome', protocolVersion: 3, features: ['draft_post'] })).toMatchObject({ features: ['draft_post'] })
    expect(DaemonToExtSchema.safeParse({ type: 'welcome', protocolVersion: 3 }).success).toBe(true)
  })
})
