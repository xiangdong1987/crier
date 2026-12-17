import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CoverInput, coverHtml, findChrome, renderCover, type RunChrome } from './cover.ts'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

let home: string
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-cover-')) })
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }) })

/** A stand-in for Chrome that writes a PNG to the --screenshot path and records its arguments. */
function fakeChrome(calls: string[][] = [], write = true): RunChrome {
  return async (_bin, args) => {
    calls.push(args)
    const shot = args.find((a) => a.startsWith('--screenshot='))!.slice('--screenshot='.length)
    if (write) fs.writeFileSync(shot, PNG)
  }
}

describe('CoverInput', () => {
  it('accepts a headline and a steps cover', () => {
    expect(CoverInput.safeParse({ layout: 'headline', title: 'Ship it\n*today*', subtitle: 'why' }).success).toBe(true)
    expect(CoverInput.safeParse({ layout: 'steps', title: 'How', points: ['a', 'b', 'c'] }).success).toBe(true)
  })

  it('rejects a steps cover without 2 to 4 points, and points on a headline', () => {
    expect(CoverInput.safeParse({ layout: 'steps', title: 'How', points: ['only one'] }).success).toBe(false)
    expect(CoverInput.safeParse({ layout: 'steps', title: 'How', points: ['a', 'b', 'c', 'd', 'e'] }).success).toBe(false)
    expect(CoverInput.safeParse({ layout: 'steps', title: 'How' }).success).toBe(false)
    expect(CoverInput.safeParse({ layout: 'headline', title: 'T', points: ['a', 'b'] }).success).toBe(false)
  })

  it('rejects an empty or too long title', () => {
    expect(CoverInput.safeParse({ layout: 'headline', title: '  ' }).success).toBe(false)
    expect(CoverInput.safeParse({ layout: 'headline', title: 'x'.repeat(41) }).success).toBe(false)
  })
})

describe('coverHtml', () => {
  it('escapes text and turns *word* into a highlight on a headline', () => {
    const html = coverHtml({ layout: 'headline', title: '<b>hi</b> *you*', subtitle: 'a & b' })
    expect(html).toContain('&lt;b&gt;hi&lt;/b&gt; <em>you</em>')
    expect(html).toContain('a &amp; b')
    expect(html).not.toContain('<b>hi</b>')
  })

  it('lists numbered points on a steps cover and leaves asterisks alone there', () => {
    const html = coverHtml({ layout: 'steps', title: '*not* marked', points: ['one', 'two'] })
    expect(html).toContain('*not* marked')
    expect(html).toMatch(/<b>1<\/b><span>one<\/span>/)
    expect(html).toMatch(/<b>2<\/b><span>two<\/span>/)
  })
})

describe('findChrome', () => {
  it('prefers CRIER_CHROME when it exists', () => {
    expect(findChrome({ CRIER_CHROME: '/opt/c' }, (p) => p === '/opt/c')).toBe('/opt/c')
  })

  it('finds a browser on PATH and returns null when there is none', () => {
    expect(findChrome({ PATH: '/a:/b' }, (p) => p === '/b/chromium')).toBe('/b/chromium')
    expect(findChrome({ PATH: '/a' }, () => false)).toBeNull()
  })
})

describe('renderCover', () => {
  const input = { layout: 'headline', title: 'Hello' } as const

  it('renders into <home>/covers, owner-only, and cleans its scratch files', async () => {
    const calls: string[][] = []
    const r = await renderCover(input, { home, chrome: '/fake/chrome', run: fakeChrome(calls) })
    expect(path.dirname(r.path)).toBe(path.join(home, 'covers'))
    expect(r.path).toMatch(/\.png$/)
    expect(fs.readFileSync(r.path)).toEqual(PNG)
    expect(fs.statSync(r.path).mode & 0o777).toBe(0o600)
    expect(calls[0]).toContain('--headless=new')
    expect(calls[0]).toContain('--window-size=1080,1440')
    const profile = calls[0].find((a) => a.startsWith('--user-data-dir='))!.slice('--user-data-dir='.length)
    expect(fs.existsSync(profile)).toBe(false)
    expect(fs.readdirSync(path.join(home, 'covers'))).toEqual([path.basename(r.path)])
  })

  it('refuses invalid input before starting Chrome', async () => {
    const calls: string[][] = []
    await expect(renderCover({ layout: 'steps', title: 'x' }, { home, chrome: '/c', run: fakeChrome(calls) }))
      .rejects.toThrow(/points/)
    expect(calls).toHaveLength(0)
  })

  it('says how to fix a missing Chrome', async () => {
    await expect(renderCover(input, { home, chrome: null, run: fakeChrome() })).rejects.toThrow(/CRIER_CHROME/)
  })

  it('fails when Chrome writes no image', async () => {
    await expect(renderCover(input, { home, chrome: '/c', run: fakeChrome([], false) })).rejects.toThrow(/no image/)
    expect(fs.readdirSync(path.join(home, 'covers'))).toEqual([])
  })

  it('removes covers older than a day', async () => {
    const dir = path.join(home, 'covers')
    fs.mkdirSync(dir, { recursive: true })
    const old = path.join(dir, 'old.png')
    fs.writeFileSync(old, PNG)
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000)
    fs.utimesSync(old, twoDaysAgo, twoDaysAgo)
    await renderCover(input, { home, chrome: '/c', run: fakeChrome() })
    expect(fs.existsSync(old)).toBe(false)
  })
})

const realChrome = findChrome(process.env)
describe.runIf(realChrome)('renderCover with a real Chrome', () => {
  it('produces a 1080x1440 PNG', async () => {
    const r = await renderCover({ layout: 'steps', title: 'Three steps', points: ['Write', 'Review', 'Post'] }, { home })
    const buf = fs.readFileSync(r.path)
    expect(buf.subarray(0, 8)).toEqual(PNG.subarray(0, 8))
    expect(buf.readUInt32BE(16)).toBe(1080)
    expect(buf.readUInt32BE(20)).toBe(1440)
  }, 30_000)
})
