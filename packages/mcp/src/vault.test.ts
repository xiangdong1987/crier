import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { StoredTask } from '@crier/protocol'
import { MAX_VAULT_FILE_CHARS, readVault, savePatterns, setVault, vaultContext, writeAnalysisNote, writePostedNote } from './vault.ts'

let home: string
let dir: string
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-home-'))
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-vault-'))
})
afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true })
  fs.rmSync(dir, { recursive: true, force: true })
})

const task = (over: Partial<StoredTask> = {}): StoredTask => ({
  id: 'abcdef12-3456', agent: 'right-click', channel: 'x', kind: 'reply', body: 'Nice work!\nSecond line', title: null,
  community: null, sourceUrl: 'https://x.com/a/status/1', sourceSummary: 'I shipped a game', reason: null, externalId: null,
  status: 'posted', createdAt: '2026-12-19T09:00:00.000Z', updatedAt: '2026-12-19T10:00:00.000Z', expiresAt: '2026-12-21T09:00:00.000Z',
  postedUrl: 'https://x.com/me/status/2', postedAt: '2026-12-19T10:00:00.000Z', finalBody: null, finalTitle: null,
  skipReason: null, imageCount: 0, ...over,
})

describe('vault config', () => {
  it('is off by default, set with defaults, and off again', () => {
    expect(readVault(home)).toBeNull()
    setVault(home, dir)
    expect(readVault(home)).toEqual({ dir, voice: 'voice.md', facts: 'facts.md', posted: 'posted', analyses: 'analyses', patterns: 'patterns.md' })
    setVault(home, null)
    expect(readVault(home)).toBeNull()
  })
  it('keeps custom file names and ignores a broken or relative config', () => {
    fs.writeFileSync(path.join(home, 'vault.json'), JSON.stringify({ dir, voice: '人设.md', posted: '已发', patterns: '发帖模式.md' }))
    expect(readVault(home)).toEqual({ dir, voice: '人设.md', facts: 'facts.md', posted: '已发', analyses: 'analyses', patterns: '发帖模式.md' })
    setVault(home, dir)
    expect(readVault(home)?.patterns).toBe('发帖模式.md')
    fs.writeFileSync(path.join(home, 'vault.json'), '{oops')
    expect(readVault(home)).toBeNull()
    fs.writeFileSync(path.join(home, 'vault.json'), JSON.stringify({ dir: 'relative/dir' }))
    expect(readVault(home)).toBeNull()
  })
  it('refuses a folder that does not exist', () => {
    expect(() => setVault(home, path.join(dir, 'missing'))).toThrow(/not a folder/)
  })
})

describe('vaultContext', () => {
  it('reads voice and facts without frontmatter, capped', () => {
    setVault(home, dir)
    fs.writeFileSync(path.join(dir, 'voice.md'), '---\ntags: [a]\n---\n# Voice\nShort and dry.')
    fs.writeFileSync(path.join(dir, 'facts.md'), 'Game: https://example.com/town\n' + 'x'.repeat(MAX_VAULT_FILE_CHARS))
    const c = vaultContext(home)
    expect(c.voice).toBe('# Voice\nShort and dry.')
    expect(c.facts?.startsWith('Game: https://example.com/town')).toBe(true)
    expect(c.facts?.length).toBe(MAX_VAULT_FILE_CHARS)
  })
  it('falls back to ~/.crier/voice.md, and has no facts without a vault', () => {
    fs.writeFileSync(path.join(home, 'voice.md'), 'Home voice')
    expect(vaultContext(home)).toEqual({ voice: 'Home voice', facts: null, patterns: null })
    setVault(home, dir)
    expect(vaultContext(home)).toEqual({ voice: 'Home voice', facts: null, patterns: null })
  })
  it('never reads outside the folder', () => {
    fs.writeFileSync(path.join(home, 'secret.md'), 'secret')
    fs.writeFileSync(path.join(home, 'vault.json'), JSON.stringify({ dir, facts: '../' + path.basename(home) + '/secret.md' }))
    expect(vaultContext(home).facts).toBeNull()
  })
})

describe('analysis notes and the patterns file', () => {
  const post = { sourceUrl: 'https://x.com/SpaceX/status/2134363928826159404', author: 'SpaceX',
    text: 'Starship moving to the pad\nfor Flight 16', stats: '479 replies, 14143 likes' }
  const at = new Date('2026-12-20T09:30:00Z')

  it('writes one analysis note with the post, its counts and the analysis, never overwriting', async () => {
    setVault(home, dir)
    const rel = await writeAnalysisNote(home, post, '## Hook\nShort.', at)
    expect(rel).toBe(path.join('analyses', '2026-12-20-spacex-26159404.md'))
    const md = fs.readFileSync(path.join(dir, rel!), 'utf8')
    expect(md).toMatch(/^---\nsource_url: https:\/\/x.com\/SpaceX\/status\/2134363928826159404\nauthor: SpaceX\nanalyzed_at: /)
    expect(md).toContain('> Starship moving to the pad\n> for Flight 16')
    expect(md).toContain('479 replies, 14143 likes')
    expect(md).toContain('## Hook\nShort.')
    const again = await writeAnalysisNote(home, post, 'second', at)
    expect(again).toBe(path.join('analyses', '2026-12-20-spacex-26159404-2.md'))
    expect(fs.readFileSync(path.join(dir, rel!), 'utf8')).toContain('## Hook')
  })

  it('has no analysis note or patterns file without a vault', async () => {
    expect(await writeAnalysisNote(home, post, 'a', at)).toBeNull()
    expect(await savePatterns(home, 'p')).toBeNull()
  })

  it('reads the patterns file into the context and backs it up before saving a new one', async () => {
    setVault(home, dir)
    fs.writeFileSync(path.join(dir, 'patterns.md'), '---\ntags: [x]\n---\n- Lead with the number.')
    expect(vaultContext(home).patterns).toBe('- Lead with the number.')
    const rel = await savePatterns(home, '- Lead with the number.\n- One idea per post.')
    expect(rel).toBe('patterns.md')
    expect(fs.readFileSync(path.join(dir, 'patterns.md'), 'utf8')).toBe('---\ntags: [x]\n---\n- Lead with the number.\n- One idea per post.\n')
    expect(fs.readFileSync(path.join(dir, 'analyses', '_previous-patterns.md'), 'utf8')).toContain('- Lead with the number.')
    fs.rmSync(path.join(dir, 'patterns.md'))
    await savePatterns(home, '- First.')
    expect(fs.readFileSync(path.join(dir, 'patterns.md'), 'utf8')).toBe('- First.\n')
  })
})

describe('writePostedNote', () => {
  it('writes one note per posted task with frontmatter, text, source and points', async () => {
    setVault(home, dir)
    const file = await writePostedNote(home, task({ finalBody: 'Edited text' }), ['shorter', 'add the link'])
    expect(file).toBe(path.join(dir, 'posted', '2026-12-19-x-reply-abcdef12.md'))
    const md = fs.readFileSync(file!, 'utf8')
    expect(md).toContain('crier_task: abcdef12-3456')
    expect(md).toContain('url: https://x.com/me/status/2')
    expect(md).toContain('source_url: https://x.com/a/status/1')
    expect(md).toContain('Edited text')
    expect(md).not.toContain('Nice work!')
    expect(md).toContain('I shipped a game')
    expect(md).toContain('- shorter')
  })
  it('does nothing without a vault, and never overwrites', async () => {
    expect(await writePostedNote(home, task(), [])).toBeNull()
    setVault(home, dir)
    const file = await writePostedNote(home, task(), [])
    fs.writeFileSync(file!, 'mine')
    expect(await writePostedNote(home, task(), [])).toBeNull()
    expect(fs.readFileSync(file!, 'utf8')).toBe('mine')
  })
  it('writes a task marked done without a link', async () => {
    setVault(home, dir)
    const md = fs.readFileSync((await writePostedNote(home, task({ postedUrl: null }), []))!, 'utf8')
    expect(md).toContain('url: ""')
  })
})
