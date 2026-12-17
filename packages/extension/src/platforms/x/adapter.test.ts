import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { StoredTask } from '@crier/protocol'
import { mkTask } from '../../core/testing'
import { adapterFor } from '../index'
import { xAdapter } from './adapter'

function task(over: Partial<StoredTask> = {}): StoredTask {
  return mkTask({
    id: 't1', kind: 'original', channel: 'x', body: 'Hello world', title: null, community: null,
    ...over,
  })
}

function docFrom(name: string): Document {
  document.body.innerHTML = readFileSync(`src/platforms/x/fixtures/${name}.html`, 'utf8')
  return document
}

describe('adapterFor', () => {
  it('returns the X adapter for x', () => {
    expect(adapterFor('x')).toBe(xAdapter)
  })
})

describe('matches', () => {
  it('accepts x.com and twitter.com only', () => {
    expect(xAdapter.matches('https://x.com/compose/post')).toBe(true)
    expect(xAdapter.matches('https://twitter.com/intent/tweet?text=a')).toBe(true)
    expect(xAdapter.matches('https://example.com/x.com')).toBe(false)
    expect(xAdapter.matches('not a url')).toBe(false)
  })
})

describe('buildTarget', () => {
  it('original has only text', () => {
    const u = new URL(xAdapter.buildTarget(task({ body: 'a b&c' })))
    expect(u.origin + u.pathname).toBe('https://twitter.com/intent/tweet')
    expect(u.searchParams.get('text')).toBe('a b&c')
    expect(u.searchParams.has('in_reply_to')).toBe(false)
  })
  it('reply adds in_reply_to', () => {
    const u = new URL(xAdapter.buildTarget(task({ kind: 'reply', sourceUrl: 'https://x.com/foo/status/123' })))
    expect(u.searchParams.get('in_reply_to')).toBe('123')
  })
  it('reply with unparsable source has no in_reply_to', () => {
    const u = new URL(xAdapter.buildTarget(task({ kind: 'reply', sourceUrl: 'https://x.com/foo' })))
    expect(u.searchParams.has('in_reply_to')).toBe(false)
  })
})

describe('fill', () => {
  it('keeps existing content', async () => {
    const doc = docFrom('compose-filled')
    expect(await xAdapter.fill(task(), doc)).toEqual({ filled: true, missingTitle: false })
    expect(doc.querySelector('[data-testid="tweetTextarea_0"]')!.textContent).toBe('Prefilled by intent')
  })
  it('writes body into an empty box', async () => {
    const doc = docFrom('compose-empty')
    expect(await xAdapter.fill(task(), doc)).toEqual({ filled: true, missingTitle: false })
    expect(doc.querySelector('[data-testid="tweetTextarea_0"]')!.textContent).toBe('Hello world')
  })
  it('reports filled:false when no compose box', async () => {
    const doc = docFrom('no-compose')
    expect((await xAdapter.fill(task(), doc)).filled).toBe(false)
  })
})

describe('detectPublished', () => {
  it('own status link already in baseline -> null', () => {
    const doc = docFrom('toast-own')
    const baseline = new Set(['https://x.com/me_user/status/222'])
    expect(xAdapter.detectPublished(task(), doc, baseline)).toBeNull()
  })
  it('new own status link whose post text starts like the draft -> returned', () => {
    const doc = docFrom('toast-own-article')
    const baseline = new Set(['https://x.com/me_user/status/111'])
    expect(xAdapter.detectPublished(task(), doc, baseline)).toBe('https://x.com/me_user/status/222')
  })
  it('new own status link whose post text does not match the draft -> null', () => {
    const doc = docFrom('toast-own-article')
    expect(xAdapter.detectPublished(task({ body: 'Something else entirely' }), doc, new Set())).toBeNull()
  })
  it('post article not rendered yet -> null (caller polls again)', () => {
    const doc = docFrom('toast-own')
    expect(xAdapter.detectPublished(task(), doc, new Set(['https://x.com/me_user/status/111']))).toBeNull()
  })
  it('other author -> null', () => {
    const doc = docFrom('toast-other')
    expect(xAdapter.detectPublished(task(), doc, new Set())).toBeNull()
  })
  it('newer layout: finds the signed-in handle in the navigation and our new reply in the thread', () => {
    const doc = docFrom('thread-new-layout')
    const baseline = new Set(['https://x.com/alice/status/100', 'https://x.com/bob/status/150'])
    expect(xAdapter.detectPublished(task(), doc, baseline)).toBe('https://x.com/me_user/status/222')
  })
  it('newer layout: our post already there before filling, or another author saying the same -> null', () => {
    const doc = docFrom('thread-new-layout')
    const all = new Set(['https://x.com/alice/status/100', 'https://x.com/bob/status/150', 'https://x.com/me_user/status/222'])
    expect(xAdapter.detectPublished(task(), doc, all)).toBeNull()
    doc.querySelector('nav a[href="/Me_User"]')!.setAttribute('href', '/someone_else')
    expect(xAdapter.detectPublished(task(), doc, new Set())).toBeNull()
  })
  it('baselineLinks captures existing status links, normalized', () => {
    const doc = docFrom('home-with-old-post')
    expect([...xAdapter.baselineLinks(doc)]).toEqual(['https://x.com/me_user/status/111'])
  })
})
