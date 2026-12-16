import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Task } from '../../core/task'
import { xiaohongshuAdapter as x } from './adapter'

function task(over: Partial<Task> = {}): Task {
  return {
    id: 't1', kind: 'original', channel: 'xiaohongshu', body: 'Body text', title: 'A title', community: null,
    sourceUrl: null, sourceSummary: null, status: 'pending', expiresAt: '2030-01-01T00:00:00Z',
    openedAt: null, channelEnabled: true, dashboardUrl: null, ...over,
  }
}
function load(): Document {
  document.body.innerHTML = readFileSync('src/platforms/xiaohongshu/fixtures/publish.html', 'utf8')
  return document
}

describe('xiaohongshu', () => {
  it('target', () => {
    expect(x.buildTarget(task())).toBe('https://creator.xiaohongshu.com/publish/publish')
  })
  it('fills title and body', async () => {
    const doc = load()
    expect(await x.fill(task(), doc)).toEqual({ filled: true, missingTitle: false })
    expect((doc.querySelector('input') as HTMLInputElement).value).toBe('A title')
    expect(doc.querySelector('.ql-editor')!.textContent).toBe('Body text')
  })
  it('null title: body only', async () => {
    const doc = load()
    expect(await x.fill(task({ title: null }), doc)).toEqual({ filled: true, missingTitle: true })
    expect((doc.querySelector('input') as HTMLInputElement).value).toBe('')
    expect(doc.querySelector('.ql-editor')!.textContent).toBe('Body text')
  })
  it('title input not found: body filled, missingTitle', async () => {
    const doc = load()
    doc.querySelector('input')!.remove()
    expect(await x.fill(task(), doc)).toEqual({ filled: true, missingTitle: true })
  })
  it('never detects', () => {
    expect(x.baselineLinks(document).size).toBe(0)
    expect(x.detectPublished(task(), document, new Set())).toBeNull()
  })
})
