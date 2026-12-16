import { describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs module
import { scanText } from './hygiene-lib.mjs'

describe('scanText', () => {
  it('flags a forbidden word, case-insensitively', () => {
    const word = ['Fu', 'fu'].join('')
    expect(scanText(`ok\nhost ${word}.example`)).toEqual([{ line: 2, reason: 'forbidden word' }])
  })
  it('flags a JWT-like string', () => {
    expect(scanText('t=' + ['ey', 'JhbGciOiJIUzI1NiJ9.abc'].join(''))).toHaveLength(1)
  })
  it('passes clean text', () => {
    expect(scanText('https://your-backend.example.com')).toEqual([])
  })
})
