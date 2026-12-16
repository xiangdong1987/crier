import fs from 'node:fs'
import crypto from 'node:crypto'
import { writeJsonAtomic } from './paths.ts'

const CODE_TTL_MS = 10 * 60_000
const MAX_WRONG = 5
export const EXTENSION_ID_RE = /^[a-p]{32}$/

interface Code { value: string; expiresAt: number; wrong: number }
interface Stored { extensionId: string; keyHash: string }

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest()

const sameString = (a: string, b: string) => crypto.timingSafeEqual(sha256(a), sha256(b))

/** Single paired extension, persisted as { extensionId, keyHash } (mode 600). */
export class Pairing {
  private code: Code | null = null

  private constructor(private file: string, private now: () => number, private stored: Stored | null) {}

  static async open(file: string, now: () => number): Promise<Pairing> {
    let stored: Stored | null = null
    try {
      const raw = JSON.parse(await fs.promises.readFile(file, 'utf8'))
      if (typeof raw?.extensionId === 'string' && /^[0-9a-f]{64}$/.test(raw?.keyHash ?? '')) {
        stored = { extensionId: raw.extensionId, keyHash: raw.keyHash }
      } else {
        process.stderr.write('crier: pairing file has an unexpected shape; treating as unpaired\n')
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        process.stderr.write(`crier: pairing file unreadable (${(e as Error).message}); treating as unpaired\n`)
      }
    }
    return new Pairing(file, now, stored)
  }

  get paired(): boolean { return this.stored !== null }
  get extensionId(): string | null { return this.stored?.extensionId ?? null }
  get codeExpiresAt(): number | null { return this.code?.expiresAt ?? null }

  /** New 6-digit code, valid 10 minutes, single use; replaces any previous code. */
  issueCode(): string {
    const value = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
    this.code = { value, expiresAt: this.now() + CODE_TTL_MS, wrong: 0 }
    return value
  }

  /** Redeem a code: on success persists the new pairing (replacing any old one) and returns the key. */
  async redeem(code: string, extensionId: string): Promise<string | null> {
    const c = this.code
    if (!c) return null
    if (this.now() >= c.expiresAt) { this.code = null; return null }
    if (!sameString(code, c.value)) {
      c.wrong++
      if (c.wrong >= MAX_WRONG) this.code = null
      return null
    }
    this.code = null
    const key = crypto.randomBytes(32).toString('hex')
    const stored = { extensionId, keyHash: sha256(key).toString('hex') }
    await writeJsonAtomic(this.file, stored, 0o600)
    this.stored = stored
    return key
  }

  verify(key: string, origin: string | undefined): boolean {
    const s = this.stored
    if (!s || origin !== `chrome-extension://${s.extensionId}`) return false
    return crypto.timingSafeEqual(sha256(key), Buffer.from(s.keyHash, 'hex'))
  }

  async clear(): Promise<void> {
    this.code = null
    this.stored = null
    await fs.promises.rm(this.file, { force: true })
  }
}
