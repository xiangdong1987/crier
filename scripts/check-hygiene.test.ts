import { describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs module
import { scanPath, scanText } from './hygiene-lib.mjs'

describe('scanText', () => {
  it('flags a forbidden word, case-insensitively', () => {
    const word = ['Fu', 'fu'].join('')
    expect(scanText(`ok\nhost ${word}.example`)).toEqual([{ line: 2, reason: 'forbidden word' }])
  })
  it('flags a JWT-like string', () => {
    expect(scanText('t=' + ['ey', 'JhbGciOiJIUzI1NiJ9.abc'].join(''))).toHaveLength(1)
  })
  it('flags a forbidden word in a file path', () => {
    const word = ['Si', 'you'].join('')
    expect(scanPath(`src/sources/${word}-board/client.ts`)).toBe('forbidden word in path')
    expect(scanPath('src/sources/marketing-board/client.ts')).toBeNull()
  })
  it('passes clean text', () => {
    expect(scanText('https://your-backend.example.com')).toEqual([])
  })
})
