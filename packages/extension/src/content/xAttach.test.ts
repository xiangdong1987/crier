import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachFiles, findAttachRoot, parseAttach, runAttach, waitForTiles } from './xAttach'

const html = (extra = '') => `<div class="root"><div><textarea></textarea></div><ul>${extra}</ul><input type="file" multiple></div>`
const tile = '<li data-media-tile="u"></li>'

describe('findAttachRoot', () => {
  it('prefers the dialog composer', () => {
    document.body.innerHTML = `<div id="home">${html()}</div><div role="dialog" id="d">${html()}</div>`
    expect(findAttachRoot(document)).toBe(document.querySelector('#d .root'))
  })
  it('skips textareas inside an article and returns null without a file input', () => {
    document.body.innerHTML = `<article>${html()}</article>`
    expect(findAttachRoot(document)).toBeNull()
    document.body.innerHTML = '<div><textarea></textarea></div>'
    expect(findAttachRoot(document)).toBeNull()
  })
  it('falls back to the page composer', () => {
    document.body.innerHTML = `<article>${html()}</article><div id="h">${html()}</div>`
    expect(findAttachRoot(document)).toBe(document.querySelector('#h .root'))
  })
})

describe('attachFiles', () => {
  it('sets the files and fires change', () => {
    document.body.innerHTML = html()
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
    document.body.innerHTML = '<div class="r"></div>' + html()
    const file = new File(['a'], 'a.png', { type: 'image/png' })
    expect(attachFiles(document.querySelector('.r')!, [file])).toBe(false)
    expect(attachFiles(document.querySelector('.root')!, [])).toBe(false)
  })
})

describe('waitForTiles', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  it('resolves true when the tiles appear, false on timeout', async () => {
    document.body.innerHTML = html()
    const root = document.querySelector('.root')!
    const p = waitForTiles(root, 1, 5000)
    await vi.advanceTimersByTimeAsync(300)
    root.querySelector('ul')!.innerHTML = tile
    await vi.advanceTimersByTimeAsync(200)
    expect(await p).toBe(true)
    const q = waitForTiles(root, 2, 1000)
    await vi.advanceTimersByTimeAsync(1200)
    expect(await q).toBe(false)
  })
})

describe('runAttach', () => {
  const img = { name: 'a.png', type: 'image/png', data: btoa('abc') }
  it('counts tiles relative to the ones already there', async () => {
    document.body.innerHTML = `<div role="dialog">${html(tile)}</div>`
    const root = document.querySelector('.root')!
    const makeList = vi.fn((fs: File[]) => { root.querySelector('ul')!.insertAdjacentHTML('beforeend', tile); return fs as unknown as FileList })
    expect(await runAttach(document, [img], { makeList, timeoutMs: 500 })).toBe(true)
    expect(makeList.mock.calls[0]![0][0]!.name).toBe('a.png')
  })
  it('is false when no tile shows up or there is no composer', async () => {
    document.body.innerHTML = html()
    expect(await runAttach(document, [img], { makeList: (fs) => fs as unknown as FileList, timeoutMs: 200 })).toBe(false)
    document.body.innerHTML = ''
    expect(await runAttach(document, [img])).toBe(false)
  })
})

describe('parseAttach', () => {
  const ok = { type: 'crier:attach', id: 'x', images: [{ name: 'a', type: 'image/png', data: 'AA==' }] }
  it('accepts a well-formed message', () => { expect(parseAttach(ok)?.id).toBe('x') })
  it('rejects malformed ones and more than 4 images', () => {
    expect(parseAttach(null)).toBeNull()
    expect(parseAttach({ ...ok, type: 'other' })).toBeNull()
    expect(parseAttach({ ...ok, id: 1 })).toBeNull()
    expect(parseAttach({ ...ok, images: [] })).toBeNull()
    expect(parseAttach({ ...ok, images: [{ name: 'a' }] })).toBeNull()
    expect(parseAttach({ ...ok, images: Array(5).fill(ok.images[0]) })).toBeNull()
  })
})
