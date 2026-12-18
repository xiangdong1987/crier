import { describe, expect, it, vi } from 'vitest'
import { afterEach, beforeEach } from 'vitest'
import { attachFiles, boxStillHasNotes, fillComposer, findComposer, fitImage, readComposer, waitForComposer } from './composer'

const loc = (pathname: string) => ({ pathname }) as Location

/** Newer layout: textarea nested a few levels under a wrapper that also holds the file input and attachment tiles. */
function composerHtml(extra = '') {
  return `<div class="root"><div><div><div><textarea rows="1"></textarea></div></div></div>
    <ul>${extra}</ul><input type="file" aria-hidden="true" multiple></div>`
}
const tile = (src: string) => `<li data-media-tile="u"><div><img src="${src}"></div></li>`

describe('findComposer', () => {
  it('finds the home box and the dialog box', () => {
    document.body.innerHTML = `<div id="home">${composerHtml()}</div>
      <div role="dialog" id="dlg"><div>${composerHtml()}</div></div>`
    const home = document.querySelector('#home textarea')!
    const dlg = document.querySelector('#dlg textarea')!
    const h = findComposer(home, loc('/home'))
    expect(h?.box).toBe(home)
    expect(h?.root).toBe(home.closest('.root'))
    const d = findComposer(dlg, loc('/compose/post'))
    expect(d?.box).toBe(dlg)
    expect(d?.root).toBe(dlg.closest('.root'))
  })

  it('finds a contenteditable box from a child element', () => {
    document.body.innerHTML = `<div class="root"><div contenteditable="true"><span id="s">hi</span></div><input type="file"></div>`
    const c = findComposer(document.querySelector('#s'), loc('/home'))
    expect(c?.box).toBe(document.querySelector('[contenteditable]'))
  })

  it('ignores search inputs and DM boxes', () => {
    document.body.innerHTML = `<div><input type="search" id="q"><input type="file"></div>
      <div>${composerHtml()}</div>
      <article><div><textarea id="reply"></textarea><input type="file"></div></article>`
    expect(findComposer(document.querySelector('#q'), loc('/home'))).toBeNull()
    const box = document.querySelectorAll('textarea')[0]
    expect(findComposer(box, loc('/messages/123'))).toBeNull()
    expect(findComposer(box, loc('/i/chat/1'))).toBeNull()
    expect(findComposer(document.querySelector('#reply'), loc('/a/status/1'))).toBeNull()
    expect(findComposer(null, loc('/home'))).toBeNull()
  })

  it('looks at most 8 ancestors up and rejects a root holding several editors', () => {
    let deep = '<textarea id="t"></textarea>'
    for (let i = 0; i < 9; i++) deep = `<div>${deep}</div>`
    document.body.innerHTML = `<div>${deep}<input type="file"></div>`
    expect(findComposer(document.querySelector('#t'), loc('/home'))).toBeNull()
    document.body.innerHTML = `<div><textarea id="a"></textarea><textarea></textarea><input type="file"></div>`
    expect(findComposer(document.querySelector('#a'), loc('/home'))).toBeNull()
  })
})

describe('readComposer', () => {
  it('returns notes and up to 4 attachment images', () => {
    const tiles = [1, 2, 3, 4, 5].map((n) => tile(`blob:https://x.com/${n}`)).join('')
      + tile('blob:https://x.com/1') + tile('https://pbs.twimg.com/media/abc?format=jpg')
    document.body.innerHTML = composerHtml(tiles + '<img src="https://pbs.twimg.com/profile_images/9/a.jpg">')
      + '<article><img src="https://pbs.twimg.com/media/timeline.jpg"></article>'
    const box = document.querySelector('textarea')!
    box.value = '  some notes \n'
    const c = findComposer(box, loc('/home'))!
    const r = readComposer(c)
    expect(r.notes).toBe('some notes')
    expect(r.imageUrls).toEqual([1, 2, 3, 4].map((n) => `blob:https://x.com/${n}`))
  })

  it('keeps pbs.twimg.com/media only under an attachment tile, and never timeline media', () => {
    document.body.innerHTML = composerHtml(tile('https://pbs.twimg.com/media/mine.jpg'))
      + '<div class="timeline"><img src="https://pbs.twimg.com/media/timeline.jpg"></div>'
    const root = document.querySelector('.root')!
    root.insertAdjacentHTML('beforeend', '<img src="https://pbs.twimg.com/media/loose.jpg">')
    const r = readComposer(findComposer(document.querySelector('textarea'), loc('/home'))!)
    expect(r.imageUrls).toEqual(['https://pbs.twimg.com/media/mine.jpg'])
  })
})

describe('fitImage', () => {
  it('steps quality, then size, then gives up', async () => {
    const ok = vi.fn(async (_s: number, q: number) => 'x'.repeat(q > 0.6 ? 300 : 100))
    expect(await fitImage(4000, ok, 200)).toBe('x'.repeat(100))
    expect(ok.mock.calls).toEqual([[1568, 0.85], [1568, 0.7], [1568, 0.55]])

    const never = vi.fn(async () => 'x'.repeat(1000))
    expect(await fitImage(4000, never, 200)).toBeNull()
    const sides = never.mock.calls.map((c) => (c as unknown[])[0] as number)
    expect(Math.min(...sides)).toBeGreaterThanOrEqual(600)
    expect(sides.slice(0, 4)).toEqual([1568, 1568, 1568, 1568])
    expect(sides.slice(4, 6)).toEqual([1254, 1003])
  })

  it('does not enlarge a small image', async () => {
    const enc = vi.fn(async () => 'x')
    await fitImage(800, enc, 10)
    expect(enc).toHaveBeenCalledWith(800, 0.85)
  })
})

describe('fillComposer', () => {
  it('fills a textarea and fires input', () => {
    document.body.innerHTML = composerHtml()
    const box = document.querySelector('textarea')!
    const onInput = vi.fn()
    box.addEventListener('input', onInput)
    expect(fillComposer(box, 'hello world')).toBe(true)
    expect(box.value).toBe('hello world')
    expect(onInput).toHaveBeenCalledTimes(1)
  })

  it('uses execCommand when it works, without the setter fallback', () => {
    document.body.innerHTML = composerHtml()
    const box = document.querySelector('textarea')!
    const exec = vi.fn((_c: string, _u: boolean, text: string) => { box.value = text; return true })
    ;(document as unknown as { execCommand: unknown }).execCommand = exec
    try {
      const onInput = vi.fn()
      box.addEventListener('input', onInput)
      expect(fillComposer(box, 'via exec')).toBe(true)
      expect(exec).toHaveBeenCalledWith('insertText', false, 'via exec')
      expect(box.value).toBe('via exec')
      expect(onInput).not.toHaveBeenCalled()
    } finally {
      delete (document as unknown as { execCommand?: unknown }).execCommand
    }
  })

  it('returns false for a detached box', () => {
    const box = document.createElement('textarea')
    expect(fillComposer(box, 'x')).toBe(false)
  })
})

describe('boxStillHasNotes', () => {
  it('compares the trimmed current text with the notes that were read', () => {
    document.body.innerHTML = composerHtml()
    const box = document.querySelector('textarea')!
    box.value = '  my notes \n'
    expect(boxStillHasNotes(box, 'my notes')).toBe(true)
    box.value = 'my notes, and I kept typing'
    expect(boxStillHasNotes(box, 'my notes')).toBe(false)
  })
})

describe('attachFiles', () => {
  it('sets the files and fires change', () => {
    document.body.innerHTML = composerHtml()
    const root = document.querySelector('.root')!
    const input = root.querySelector('input')!
    const onChange = vi.fn()
    input.addEventListener('change', onChange)
    const marker = { marker: true } as unknown as FileList
    const files = [new File(['a'], 'a.png', { type: 'image/png' })]
    const makeList = vi.fn(() => marker)
    expect(attachFiles(root, files, makeList)).toBe(true)
    expect(makeList).toHaveBeenCalledWith(files)
    expect(input.files).toBe(marker)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('returns false without an input or files', () => {
    document.body.innerHTML = '<div class="r"></div>' + composerHtml()
    const file = new File(['a'], 'a.png', { type: 'image/png' })
    expect(attachFiles(document.querySelector('.r')!, [file])).toBe(false)
    expect(attachFiles(document.querySelector('.root')!, [])).toBe(false)
  })
})

describe('waitForComposer', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  const docAt = () => document

  it('finds the dialog composer, preferring it over the home box', async () => {
    document.body.innerHTML = `<div id="home">${composerHtml()}</div>`
    const p = waitForComposer(docAt(), 5000)
    await vi.advanceTimersByTimeAsync(300)
    document.body.insertAdjacentHTML('beforeend', `<div role="dialog" id="dlg">${composerHtml()}</div>`)
    await vi.advanceTimersByTimeAsync(300)
    const c = await p
    expect(c?.box).toBe(document.querySelector('#dlg textarea'))
  })

  it('falls back to a box outside any dialog after the grace period', async () => {
    document.body.innerHTML = `<div id="home">${composerHtml()}</div>`
    const p = waitForComposer(docAt(), 10_000)
    await vi.advanceTimersByTimeAsync(3500)
    expect((await p)?.box).toBe(document.querySelector('#home textarea'))
  })

  it('gives up with null after the timeout', async () => {
    document.body.innerHTML = ''
    const p = waitForComposer(docAt(), 1000)
    await vi.advanceTimersByTimeAsync(1500)
    expect(await p).toBeNull()
  })
})
