import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import config from '../wxt.config'

/** Chrome derives the extension ID from the manifest key: sha256 of the DER public key, first 32 hex chars mapped 0-f -> a-p. */
const idFromKey = (key: string) =>
  createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32)
    .replace(/[0-9a-f]/g, (c) => String.fromCharCode(97 + parseInt(c, 16)))

describe('manifest key', () => {
  it('pins the extension ID', () => {
    const key = (config.manifest as { key?: string }).key
    expect(typeof key).toBe('string')
    expect(idFromKey(key!)).toBe('hffkcogcdjkdefihffnankihckimdpil')
  })
})
