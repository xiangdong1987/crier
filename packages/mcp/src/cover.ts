// Cover images for image-first channels: the AI fills a fixed template and a local headless Chrome
// screenshots it at 1080x1440 (3:4). Nothing leaves the machine.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import { z } from 'zod'
import { crierHome } from './paths.ts'

const line = (max: number) => z.string().trim().min(1).max(max)

export const CoverInput = z.object({
  layout: z.enum(['headline', 'steps']),
  title: line(40),
  subtitle: line(80).optional(),
  points: z.array(line(30)).min(2).max(4).optional(),
  tag: line(12).optional(),
  footer: line(24).optional(),
}).superRefine((c, ctx) => {
  if (c.layout === 'steps' && !c.points) ctx.addIssue({ code: 'custom', path: ['points'], message: 'the steps layout needs 2 to 4 points' })
  if (c.layout === 'headline' && c.points) ctx.addIssue({ code: 'custom', path: ['points'], message: 'points are only for the steps layout' })
})
export type CoverInput = z.infer<typeof CoverInput>

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const STYLE = `*{margin:0;box-sizing:border-box}
html,body{width:1080px;height:1440px;overflow:hidden}
body{font-family:"PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Microsoft YaHei",sans-serif;color:#1d1d1f}
.page{width:1080px;height:1440px;position:relative;padding:110px 96px}
h1{white-space:pre-line;text-wrap:balance;font-weight:800}
.headline{background:#fff6e9}
.headline .tag{display:inline-block;background:#1d1d1f;color:#fff6e9;font-size:40px;font-weight:600;padding:14px 30px;border-radius:999px;margin-bottom:90px}
.headline h1{font-size:132px;line-height:1.12;letter-spacing:-2px;max-height:660px}
.headline h1 em{font-style:normal;white-space:nowrap;background:linear-gradient(transparent 58%,#ffc43d 58%)}
.headline .sub{margin-top:70px;font-size:56px;line-height:1.5;color:#55514a;font-weight:500;text-wrap:pretty}
.headline .foot{position:absolute;left:96px;right:96px;bottom:100px;font-size:38px;color:#8a8378}
.steps{background:#14213d;color:#fff}
.steps .tag{font-size:42px;color:#7fd1ae;font-weight:600;letter-spacing:4px;margin-bottom:40px}
.steps h1{font-size:112px;line-height:1.18;max-height:400px}
.steps ol{list-style:none;margin-top:90px;padding:0}
.steps li{display:flex;gap:36px;align-items:center;background:rgba(255,255,255,.07);border-radius:36px;padding:44px 48px;margin-bottom:34px;font-size:52px;line-height:1.4;font-weight:500;text-wrap:pretty}
.steps li b{flex:none;width:84px;height:84px;border-radius:50%;background:#7fd1ae;color:#14213d;display:flex;align-items:center;justify-content:center;font-size:46px}
.steps .foot{position:absolute;left:96px;bottom:90px;font-size:36px;color:rgba(255,255,255,.5)}`

// Shrinks the title until it neither overflows sideways nor exceeds its height budget.
const FIT = `const h=document.querySelector('h1');let s=parseFloat(getComputedStyle(h).fontSize);
while(s>48&&(h.scrollWidth>h.clientWidth||h.scrollHeight>parseFloat(getComputedStyle(h).maxHeight))){s-=4;h.style.fontSize=s+'px'}`

export function coverHtml(c: CoverInput): string {
  const tag = c.tag ? `<div class="tag">${esc(c.tag)}</div>` : ''
  const foot = c.footer ? `<div class="foot">${esc(c.footer)}</div>` : ''
  const body = c.layout === 'steps'
    ? `${tag}<h1>${esc(c.title)}</h1><ol>${c.points!.map((p, i) => `<li><b>${i + 1}</b><span>${esc(p)}</span></li>`).join('')}</ol>${foot}`
    : `${tag}<h1>${esc(c.title).replace(/\*(.+?)\*/g, '<em>$1</em>')}</h1>${c.subtitle ? `<p class="sub">${esc(c.subtitle)}</p>` : ''}${foot}`
  return `<!doctype html><html><head><meta charset="utf-8"><style>${STYLE}</style></head>` +
    `<body><div class="page ${c.layout}">${body}</div><script>${FIT}</script></body></html>`
}

const MAC_APPS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
]
const PATH_NAMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']

/** The browser used to render covers: CRIER_CHROME, then the usual macOS apps, then names on PATH. */
export function findChrome(env: NodeJS.ProcessEnv, exists: (p: string) => boolean = fs.existsSync): string | null {
  if (env.CRIER_CHROME) return exists(env.CRIER_CHROME) ? env.CRIER_CHROME : null
  for (const p of MAC_APPS) if (exists(p)) return p
  for (const dir of (env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    for (const name of PATH_NAMES) if (exists(path.join(dir, name))) return path.join(dir, name)
  }
  return null
}

export type RunChrome = (bin: string, args: string[]) => Promise<void>

const runChrome: RunChrome = (bin, args) => new Promise((resolve, reject) => {
  execFile(bin, args, { timeout: 30_000 }, (e) => (e ? reject(new Error(`Chrome failed: ${e.message}`)) : resolve()))
})

const KEEP_MS = 86_400_000

export interface RenderOptions { home?: string; chrome?: string | null; run?: RunChrome }

/** Renders a cover to <home>/covers/<uuid>.png and returns its absolute path. */
export async function renderCover(raw: unknown, opts: RenderOptions = {}): Promise<{ path: string; width: number; height: number }> {
  const parsed = CoverInput.safeParse(raw)
  if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join('.') || 'cover'}: ${i.message}`).join('; '))
  const chrome = opts.chrome === undefined ? findChrome(process.env) : opts.chrome
  if (!chrome) throw new Error('No Chrome, Chromium or Edge found to render the cover; install one or set CRIER_CHROME to its executable')

  const dir = path.join(opts.home ?? crierHome(), 'covers')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f)
    if (Date.now() - fs.statSync(p).mtimeMs > KEEP_MS) fs.rmSync(p, { force: true })
  }

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-cover-'))
  const out = path.join(dir, `${crypto.randomUUID()}.png`)
  try {
    const html = path.join(scratch, 'cover.html')
    const shot = path.join(scratch, 'cover.png')
    fs.writeFileSync(html, coverHtml(parsed.data))
    await (opts.run ?? runChrome)(chrome, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
      `--user-data-dir=${path.join(scratch, 'profile')}`, '--window-size=1080,1440', `--screenshot=${shot}`,
      `file://${html}`,
    ])
    if (!fs.existsSync(shot) || fs.statSync(shot).size === 0) throw new Error('Chrome finished but produced no image')
    fs.copyFileSync(shot, out)
    fs.chmodSync(out, 0o600)
    return { path: out, width: 1080, height: 1440 }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}
