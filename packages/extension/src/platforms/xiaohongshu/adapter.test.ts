import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { StoredTask } from '@crier/protocol'
import { mkTask } from '../../core/testing'
import { xiaohongshuAdapter as x } from './adapter'

function task(over: Partial<StoredTask> = {}): StoredTask {
  return mkTask({
    id: 't1', kind: 'original', channel: 'xiaohongshu', body: 'Body text', title: 'A title', community: null,
    ...over,
  })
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
