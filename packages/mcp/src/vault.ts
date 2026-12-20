// The owner's notes folder (e.g. an Obsidian vault folder): the AI's memory. The daemon reads the voice and facts
// files into prompts, writes one note per posted task, and keeps what it learned from other people's posts
// (one note per analysis, merged into a patterns file that post prompts read). Plain files only; nothing outside the folder is touched.
import fs from 'node:fs'
import path from 'node:path'
import type { StoredTask } from '@crier/protocol'

export interface VaultConfig { dir: string; voice: string; facts: string; posted: string; analyses: string; patterns: string }

export const MAX_VAULT_FILE_CHARS = 8000
const DEFAULTS = { voice: 'voice.md', facts: 'facts.md', posted: 'posted', analyses: 'analyses', patterns: 'patterns.md' }
const configFile = (home: string) => path.join(home, 'vault.json')

/** The configured folder, or null when none is set (or the config is unusable). */
export function readVault(home: string): VaultConfig | null {
  let raw: unknown
  try { raw = JSON.parse(fs.readFileSync(configFile(home), 'utf8')) } catch { return null }
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.dir !== 'string' || !path.isAbsolute(r.dir)) return null
  const pick = (k: keyof typeof DEFAULTS) => (typeof r[k] === 'string' && r[k] ? (r[k] as string) : DEFAULTS[k])
  return { dir: r.dir, voice: pick('voice'), facts: pick('facts'), posted: pick('posted'), analyses: pick('analyses'), patterns: pick('patterns') }
}

/** Point the daemon at a folder (keeping custom file names), or turn it off with null. */
export function setVault(home: string, dir: string | null): void {
  if (dir === null) { fs.rmSync(configFile(home), { force: true }); return }
  const abs = path.resolve(dir)
  if (!fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${abs} is not a folder`)
  const old = readVault(home)
  const keep = old ? { voice: old.voice, facts: old.facts, posted: old.posted, analyses: old.analyses, patterns: old.patterns } : DEFAULTS
  fs.writeFileSync(configFile(home), JSON.stringify({ dir: abs, ...keep }, null, 2) + '\n', { mode: 0o600 })
}

/** `name` resolved inside `dir`, or null if it would point outside it. */
function inside(dir: string, name: string): string | null {
  const p = path.resolve(dir, name)
  return p.startsWith(path.resolve(dir) + path.sep) ? p : null
}

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/

function readText(file: string | null): string | null {
  if (!file) return null
  let s: string
  try { s = fs.readFileSync(file, 'utf8') } catch { return null }
  s = s.replace(FRONTMATTER, '').trim()
  return s ? s.slice(0, MAX_VAULT_FILE_CHARS) : null
}

/** The owner's voice (vault first, then ~/.crier/voice.md), facts and posting patterns, for the AI prompts. */
export function vaultContext(home: string): { voice: string | null; facts: string | null; patterns: string | null } {
  const v = readVault(home)
  const voice = (v && readText(inside(v.dir, v.voice))) ?? readText(path.join(home, 'voice.md'))
  return { voice, facts: v ? readText(inside(v.dir, v.facts)) : null, patterns: v ? readText(inside(v.dir, v.patterns)) : null }
}

export interface AnalyzedPost { sourceUrl: string; author: string; text: string; stats?: string; translatedFrom?: string }

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'post'

/**
 * Write the note for one analyzed post: `<analyses>/<date>-<author>-<last 8 of the post id>.md`, with `-2`, `-3`…
 * when that post was analyzed before. Returns the path inside the folder, or null without a vault.
 */
export async function writeAnalysisNote(home: string, post: AnalyzedPost, analysis: string, at: Date): Promise<string | null> {
  const v = readVault(home)
  const dir = v && inside(v.dir, v.analyses)
  if (!v || !dir) return null
  const id = post.sourceUrl.match(/\/status\/(\d+)/)?.[1] ?? ''
  const base = `${at.toISOString().slice(0, 10)}-${slug(post.author)}-${id.slice(-8) || 'post'}`
  const md = [
    '---',
    `source_url: ${yaml(post.sourceUrl)}`,
    `author: ${yaml(post.author)}`,
    `analyzed_at: ${yaml(at.toISOString())}`,
    ...(post.stats ? [`stats: ${yaml(post.stats)}`] : []),
    '---',
    '',
    `# @${post.author}: ${post.text.split('\n')[0].slice(0, 60)}`,
    '',
    ...post.text.split('\n').map((l) => `> ${l}`),
    '',
    ...(post.stats ? [`**${post.stats}**`, ''] : []),
    ...(post.translatedFrom ? [`(${post.translatedFrom})`, ''] : []),
    analysis.trim(),
    '',
  ].join('\n')
  await fs.promises.mkdir(dir, { recursive: true })
  for (let n = 1; n < 100; n++) {
    const name = n === 1 ? `${base}.md` : `${base}-${n}.md`
    try {
      await fs.promises.writeFile(path.join(dir, name), md, { flag: 'wx' })
      return path.join(v.analyses, name)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
  }
  throw new Error('too many analyses of this post today')
}

/**
 * Replace the patterns file's body with `body`, keeping its frontmatter. The old file is first copied to
 * `<analyses>/_previous-<name>`. Returns the path inside the folder, or null without a vault.
 */
export async function savePatterns(home: string, body: string): Promise<string | null> {
  const v = readVault(home)
  const file = v && inside(v.dir, v.patterns)
  const backupDir = v && inside(v.dir, v.analyses)
  if (!v || !file || !backupDir) return null
  let old: string | null = null
  try { old = await fs.promises.readFile(file, 'utf8') } catch { /* first patterns file */ }
  if (old !== null) {
    await fs.promises.mkdir(backupDir, { recursive: true })
    await fs.promises.writeFile(path.join(backupDir, `_previous-${path.basename(file)}`), old)
  }
  const front = old?.match(FRONTMATTER)?.[0] ?? ''
  await fs.promises.mkdir(path.dirname(file), { recursive: true })
  await fs.promises.writeFile(file, `${front}${body.trim()}\n`)
  return v.patterns
}

const yaml = (s: string | null) => (s === null || s === '' ? '""' : /^[\w:/.?=&%#@+~-]+$/.test(s) ? s : JSON.stringify(s))

/** Write the note for a posted task; returns its path, or null when there is no vault or the note already exists. */
export async function writePostedNote(home: string, t: StoredTask, points: string[]): Promise<string | null> {
  const v = readVault(home)
  const dir = v && inside(v.dir, v.posted)
  if (!dir) return null
  const at = t.postedAt ?? t.updatedAt
  const file = path.join(dir, `${at.slice(0, 10)}-${t.channel}-${t.kind}-${t.id.slice(0, 8)}.md`)
  const text = t.finalBody ?? t.body
  const title = t.finalTitle ?? t.title
  const md = [
    '---',
    `crier_task: ${yaml(t.id)}`,
    `channel: ${t.channel}`,
    `kind: ${t.kind}`,
    `agent: ${yaml(t.agent)}`,
    `posted_at: ${yaml(at)}`,
    `url: ${yaml(t.postedUrl)}`,
    `source_url: ${yaml(t.sourceUrl)}`,
    '---',
    '',
    `# ${(title ?? text.split('\n')[0]).slice(0, 80)}`,
    '',
    ...(title ? [`**${title}**`, ''] : []),
    text,
    '',
    ...(t.sourceSummary ? ['## Source', '', ...t.sourceSummary.split('\n').map((l) => `> ${l}`), ''] : []),
    ...(points.length ? ['## Polish points', '', ...points.map((p) => `- ${p}`), ''] : []),
  ].join('\n')
  await fs.promises.mkdir(dir, { recursive: true })
  try {
    await fs.promises.writeFile(file, md, { flag: 'wx' })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return null
    throw e
  }
  return file
}

const pointsFile = (home: string) => path.join(home, 'points.json')
const MAX_POINTS_TASKS = 200

function readPoints(home: string): Record<string, string[]> {
  try {
    const r = JSON.parse(fs.readFileSync(pointsFile(home), 'utf8')) as unknown
    return r && typeof r === 'object' && !Array.isArray(r) ? (r as Record<string, string[]>) : {}
  } catch { return {} }
}

function writePoints(home: string, all: Record<string, string[]>): void {
  const keys = Object.keys(all)
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_POINTS_TASKS))) delete all[k]
  fs.writeFileSync(pointsFile(home), JSON.stringify(all), { mode: 0o600 })
}

/** Remember the polish points behind a task's saved body, until the task is posted or dropped. */
export function addPoints(home: string, id: string, points: string): void {
  const p = points.trim()
  if (!p) return
  const all = readPoints(home)
  all[id] = [...(all[id] ?? []), p]
  writePoints(home, all)
}

/** The task's polish points, forgotten once taken. */
export function takePoints(home: string, id: string): string[] {
  const all = readPoints(home)
  const p = all[id] ?? []
  if (id in all) { delete all[id]; writePoints(home, all) }
  return p
}
