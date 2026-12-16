import { describe, expect, it } from 'vitest'
import type { StoredTask } from '@crier/protocol'
import { mkTask } from '../../core/testing'
import { adapterFor } from '../index'
import { copyOnlyAdapter as c } from './adapter'

function task(over: Partial<StoredTask> = {}): StoredTask {
  return mkTask({
    id: 't1', kind: 'original', channel: 'v2ex', body: 'b',
    ...over,
  })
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
    expect(c.buildTarget(task({ kind: 'reply', channel: 'other' as never }))).toBe('')
    expect(c.buildTarget(task({ channel: 'other' as never }))).toBe('')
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
    expect(adapterFor('whatever' as never)).toBe(c)
  })
})
