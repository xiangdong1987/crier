import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Task } from '../../core/task'
import { redditAdapter as r } from './adapter'

function task(over: Partial<Task> = {}): Task {
  return {
    id: 't1', kind: 'original', channel: 'reddit', body: 'Body text', title: 'A title', community: 'test',
    sourceUrl: null, sourceSummary: null, status: 'pending', expiresAt: '2030-01-01T00:00:00Z',
    openedAt: null, channelEnabled: true, dashboardUrl: null, ...over,
  }
}
function load(name: string, url = 'https://www.reddit.com/'): Document {
  document.body.innerHTML = readFileSync(`src/platforms/reddit/fixtures/${name}.html`, 'utf8')
  ;(window as any).happyDOM.setURL(url)
  return document
}

describe('buildTarget', () => {
  it('original with and without community', () => {
    expect(r.buildTarget(task())).toBe('https://www.reddit.com/r/test/submit')
    expect(r.buildTarget(task({ community: null }))).toBe('https://www.reddit.com/submit')
  })
  it('reply opens source', () => {
    expect(r.buildTarget(task({ kind: 'reply', sourceUrl: 'https://www.reddit.com/r/a/comments/1/x/' })))
      .toBe('https://www.reddit.com/r/a/comments/1/x/')
  })
})

describe('fill original', () => {
  it('fills title and body', async () => {
    const doc = load('submit')
    expect(await r.fill(task(), doc)).toEqual({ filled: true, missingTitle: false })
    expect((doc.querySelector('textarea[name=title]') as HTMLTextAreaElement).value).toBe('A title')
    expect(doc.querySelector('[contenteditable]')!.textContent).toBe('Body text')
  })
  it('null title: body only, missingTitle', async () => {
    const doc = load('submit')
    expect(await r.fill(task({ title: null }), doc)).toEqual({ filled: true, missingTitle: true })
    expect((doc.querySelector('textarea[name=title]') as HTMLTextAreaElement).value).toBe('')
    expect(doc.querySelector('[contenteditable]')!.textContent).toBe('Body text')
  })
  it('title input not found: body filled, missingTitle', async () => {
    const doc = load('submit')
    doc.querySelector('textarea[name=title]')!.remove()
    expect(await r.fill(task(), doc)).toEqual({ filled: true, missingTitle: true })
  })
  it('no editor: not filled', async () => {
    expect(await r.fill(task(), load('thread-no-user'))).toEqual({ filled: false, missingTitle: false })
  })
})

describe('fill reply', () => {
  it('fills the top-level comment box', async () => {
    const doc = load('thread')
    expect(await r.fill(task({ kind: 'reply' }), doc)).toEqual({ filled: true, missingTitle: false })
    expect(doc.querySelector('shreddit-comment-composer [contenteditable]')!.textContent).toBe('Body text')
  })
})

describe('detect original', () => {
  it('baseline holds starting url; nothing detected until it changes', () => {
    const base = r.baselineLinks(load('submit', 'https://www.reddit.com/r/test/submit'))
    expect(r.detectPublished(task(), document, base)).toBeNull()
    const doc = load('post', 'https://www.reddit.com/r/test/comments/xyz789/a_title/?utm=1')
    expect(r.detectPublished(task(), doc, base)).toBe('https://www.reddit.com/r/test/comments/xyz789/')
  })
  it('post by another author: null', () => {
    const doc = load('post', 'https://www.reddit.com/r/test/comments/xyz789/a_title/')
    doc.querySelector('shreddit-post')!.setAttribute('author', 'bob')
    expect(r.detectPublished(task(), doc, new Set())).toBeNull()
  })
  it('post page with unknown current user: null', () => {
    const doc = load('post', 'https://www.reddit.com/r/test/comments/xyz789/a_title/')
    doc.querySelector('header')!.remove()
    expect(r.detectPublished(task(), doc, new Set())).toBeNull()
  })
  it('post page without a post author: null', () => {
    const doc = load('post', 'https://www.reddit.com/r/test/comments/xyz789/a_title/')
    doc.querySelector('shreddit-post')!.remove()
    expect(r.detectPublished(task(), doc, new Set())).toBeNull()
  })
  it('already on a comments page at baseline is never returned', () => {
    const doc = load('submit', 'https://www.reddit.com/r/test/comments/old1/x/')
    const base = r.baselineLinks(doc)
    expect(r.detectPublished(task(), doc, base)).toBeNull()
  })
})

describe('detect reply', () => {
  const reply = () => task({ kind: 'reply' })
  it('only own, new comments', () => {
    const base = r.baselineLinks(load('thread', 'https://www.reddit.com/r/test/comments/abc123/post/'))
    const doc = load('thread-after', 'https://www.reddit.com/r/test/comments/abc123/post/')
    expect(r.detectPublished(reply(), doc, base))
      .toBe('https://www.reddit.com/r/test/comments/abc123/post/c4/')
  })
  it('own new comment with non-matching text: null', () => {
    const doc = load('thread-after-mismatch', 'https://www.reddit.com/r/test/comments/abc123/post/')
    expect(r.detectPublished(reply(), doc, new Set(['https://www.reddit.com/r/test/comments/abc123/post/c2/']))).toBeNull()
  })
  it('own new comment with matching text is returned (whitespace/case-insensitive)', () => {
    const doc = load('thread-after-mismatch', 'https://www.reddit.com/r/test/comments/abc123/post/')
    expect(r.detectPublished(task({ kind: 'reply', body: 'Something unrelated' }), doc, new Set(['https://www.reddit.com/r/test/comments/abc123/post/c2/'])))
      .toBe('https://www.reddit.com/r/test/comments/abc123/post/c7/')
  })
  it('own existing comment in baseline is not returned', () => {
    const doc = load('thread')
    expect(r.detectPublished(reply(), doc, r.baselineLinks(doc))).toBeNull()
  })
  it('unknown user: null', () => {
    const doc = load('thread-no-user')
    expect(r.detectPublished(reply(), doc, new Set())).toBeNull()
  })
})
