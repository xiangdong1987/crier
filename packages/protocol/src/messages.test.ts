import { describe, expect, it } from 'vitest'
import { DaemonToExtSchema, ExtToDaemonSchema, PROTOCOL_VERSION } from './index.ts'

describe('message schemas', () => {
  it('parses every ext->daemon message', () => {
    for (const m of [
      { type: 'hello', key: 'k' }, { type: 'pair', code: '123456', extensionId: 'abc' },
      { type: 'open', id: '1' }, { type: 'skip', id: '1' }, { type: 'skip', id: '1', reason: 'no' },
      { type: 'edit', id: '1', body: 'b' }, { type: 'edit', id: '1', body: 'b', title: null },
      { type: 'posted', id: '1', url: 'https://x.com/a/status/1' },
    ]) expect(ExtToDaemonSchema.safeParse(m).success).toBe(true)
  })
  it('parses every daemon->ext message', () => {
    const task = { id: '1', agent: 'a', channel: 'x', kind: 'original', body: 'b', title: null, community: null, sourceUrl: null,
      sourceSummary: null, reason: null, externalId: null, status: 'pending', createdAt: 'x', updatedAt: 'x', expiresAt: 'x',
      postedUrl: null, postedAt: null, finalBody: null, finalTitle: null, skipReason: null }
    for (const m of [
      { type: 'paired', key: 'k' }, { type: 'welcome', protocolVersion: PROTOCOL_VERSION },
      { type: 'snapshot', tasks: [task] }, { type: 'ping' },
      { type: 'error', code: 'bad_key', message: 'm' }, { type: 'error', code: 'bad_request', message: 'm', status: 'posted' }, { type: 'ack', id: '1', status: 'opened' },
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
  it('rejects unknown type and bad shapes', () => {
    expect(ExtToDaemonSchema.safeParse({ type: 'nope' }).success).toBe(false)
    expect(ExtToDaemonSchema.safeParse({ type: 'open' }).success).toBe(false)
    expect(DaemonToExtSchema.safeParse({ type: 'nope' }).success).toBe(false)
    expect(DaemonToExtSchema.safeParse({ type: 'error', code: 'zzz', message: 'm' }).success).toBe(false)
    expect(DaemonToExtSchema.safeParse({ type: 'ack', id: '1', status: 'bogus' }).success).toBe(false)
  })
})
