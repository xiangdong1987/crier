import { describe, expect, it } from 'vitest'
import type { Task } from '../../core/task'
import { adapterFor } from '../index'
import { copyOnlyAdapter as c } from './adapter'

function task(over: Partial<Task> = {}): Task {
  return {
    id: 't1', kind: 'original', channel: 'v2ex', body: 'b', title: null, community: null,
    sourceUrl: null, sourceSummary: null, status: 'pending', expiresAt: '2030-01-01T00:00:00Z',
    openedAt: null, channelEnabled: true, dashboardUrl: null, ...over,
  }
}

describe('copy-only', () => {
  it('targets', () => {
    expect(c.buildTarget(task())).toBe('https://www.v2ex.com/new')
    expect(c.buildTarget(task({ channel: 'hn' }))).toBe('https://news.ycombinator.com/submit')
    expect(c.buildTarget(task({ kind: 'reply', channel: 'hn', sourceUrl: 'https://news.ycombinator.com/item?id=1' })))
      .toBe('https://news.ycombinator.com/item?id=1')
  })
  it('reply without a source opens the site new-post page; unknown channel gives no page', () => {
    expect(c.buildTarget(task({ kind: 'reply' }))).toBe('https://www.v2ex.com/new')
    expect(c.buildTarget(task({ kind: 'reply', channel: 'hn' }))).toBe('https://news.ycombinator.com/submit')
    expect(c.buildTarget(task({ kind: 'reply', channel: 'other' }))).toBe('')
    expect(c.buildTarget(task({ channel: 'other' }))).toBe('')
  })
  it('matches only the pages the content script runs on', () => {
    expect(c.matches('https://www.v2ex.com/new')).toBe(true)
    expect(c.matches('https://news.ycombinator.com/item?id=1')).toBe(true)
    expect(c.matches('https://example.com/')).toBe(false)
  })
  it('does not fill or detect', async () => {
    expect(await c.fill(task(), document)).toEqual({ filled: false, missingTitle: false })
    expect(c.baselineLinks(document).size).toBe(0)
    expect(c.detectPublished(task(), document, new Set())).toBeNull()
  })
  it('adapterFor routes unknown channels here', () => {
    expect(adapterFor('v2ex')).toBe(c)
    expect(adapterFor('whatever')).toBe(c)
  })
})
