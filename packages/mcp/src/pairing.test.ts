import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Pairing } from './pairing.ts'

const EXT = 'a'.repeat(32)
const ORIGIN = `chrome-extension://${EXT}`
let dir: string
let t: number
const now = () => t

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-pair-'))
  t = Date.UTC(2026, 11, 16)
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('Pairing', () => {
  it('issues a 6-digit code that redeems once into a key stored as a hash (mode 600)', async () => {
    const file = path.join(dir, 'pairing.json')
    const p = await Pairing.open(file, now)
    expect(p.paired).toBe(false)
    const code = p.issueCode()
    expect(code).toMatch(/^\d{6}$/)
    const key = await p.redeem(code, EXT)
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(await p.redeem(code, EXT)).toBeNull()
    expect(p.verify(key!, ORIGIN)).toBe(true)
    expect(p.verify(key!, 'chrome-extension://' + 'b'.repeat(32))).toBe(false)
    expect(p.verify(key!, undefined)).toBe(false)
    expect(p.verify('0'.repeat(64), ORIGIN)).toBe(false)
    expect(p.verify('short', ORIGIN)).toBe(false)
    const raw = fs.readFileSync(file, 'utf8')
    expect(raw).not.toContain(key!)
    expect(JSON.parse(raw)).toEqual({ extensionId: EXT, keyHash: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    const again = await Pairing.open(file, now)
    expect(again.verify(key!, ORIGIN)).toBe(true)
    expect(again.extensionId).toBe(EXT)
  })

  it('expires codes after 10 minutes and a new code invalidates the old one', async () => {
    const p = await Pairing.open(path.join(dir, 'pairing.json'), now)
    const old = p.issueCode()
    const fresh = p.issueCode()
    if (old !== fresh) expect(await p.redeem(old, EXT)).toBeNull()
    t += 11 * 60_000
    expect(await p.redeem(fresh, EXT)).toBeNull()
  })

  it('burns a code after 5 wrong attempts', async () => {
    const p = await Pairing.open(path.join(dir, 'pairing.json'), now)
    const code = p.issueCode()
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i++) expect(await p.redeem(wrong, EXT)).toBeNull()
    expect(await p.redeem(code, EXT)).toBeNull()
  })

  it('re-pairing replaces the old key; clear removes pairing', async () => {
    const file = path.join(dir, 'pairing.json')
    const p = await Pairing.open(file, now)
    const k1 = await p.redeem(p.issueCode(), EXT)
    const k2 = await p.redeem(p.issueCode(), EXT)
    expect(p.verify(k1!, ORIGIN)).toBe(false)
    expect(p.verify(k2!, ORIGIN)).toBe(true)
    await p.clear()
    expect(p.paired).toBe(false)
    expect(p.verify(k2!, ORIGIN)).toBe(false)
    expect(fs.existsSync(file)).toBe(false)
  })
})
