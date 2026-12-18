let host: HTMLElement | null = null
/** Whether the toast on screen is a busy one: the next toast then settles in place instead of popping in again. */
let wasBusy = false

/** How long a busy toast stays if nothing replaces it (the daemon gives up generating a post after 90 s; a little longer so the real outcome always replaces it). */
export const BUSY_MS = 100_000

/** busy: the AI is drafting (glowing ring, ripples, shimmer). ok: it worked (green check). */
export type ToastKind = 'busy' | 'ok'

const STYLE = `
.box{position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:340px;padding:1.5px;border-radius:12px;overflow:hidden;
  font:13px/1.4 system-ui,sans-serif;color:#fff;box-shadow:0 8px 28px rgba(0,0,0,.35);animation:crier-rise .45s cubic-bezier(.2,.9,.3,1.2)}
.box.settle{animation:none}
.ring{position:absolute;inset:-60%;background:conic-gradient(from 0deg,#7f77dd,#1d9e75,#378add,#d4537e,#7f77dd);animation:crier-spin 2.2s linear infinite}
.box.settle .ring{animation:crier-spin 2.2s linear infinite,crier-fade .5s ease-out forwards}
.inner{position:relative;display:flex;gap:10px;align-items:center;padding:10px 14px;background:#0e0e10;border-radius:10.5px}
.box:not(.busy):not(.settle) .inner{border:1px solid #2c2c30;padding:9.5px 13.5px}
.box.ok .inner{border-color:#1d9e75}
.dot{position:relative;flex:none;width:18px;height:18px;display:inline-flex;align-items:center;justify-content:center}
.dot::before,.dot::after{content:"";position:absolute;inset:0;border-radius:50%;border:1.5px solid #7f77dd;animation:crier-ripple 1.4s ease-out infinite}
.dot::after{animation-delay:.7s}
.dot i{width:7px;height:7px;border-radius:50%;background:#fff}
.check{flex:none;width:18px;height:18px;border-radius:50%;background:#1d9e75;display:inline-flex;align-items:center;justify-content:center;animation:crier-pop .4s ease-out}
.check svg{width:11px;height:11px}
.shim{background:linear-gradient(90deg,#99a 0%,#fff 25%,#99a 50%) 0 0/200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:crier-shimmer 1.6s linear infinite}
@keyframes crier-spin{to{transform:rotate(360deg)}}
@keyframes crier-fade{to{opacity:0}}
@keyframes crier-rise{from{transform:translateY(24px) scale(.96);opacity:0}to{transform:none;opacity:1}}
@keyframes crier-ripple{0%{transform:scale(.6);opacity:.9}100%{transform:scale(2.4);opacity:0}}
@keyframes crier-pop{0%{transform:scale(.4)}70%{transform:scale(1.2)}100%{transform:scale(1)}}
@keyframes crier-shimmer{to{background-position:-200% 0}}
@media (prefers-reduced-motion: reduce){.box,.check{animation:none}.ring,.dot::before,.dot::after,.shim{animation-duration:6s}}`

const CHECK_SVG = '<svg viewBox="0 0 12 12" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.2 5 8.6 9.5 3.6"/></svg>'

/**
 * Small fixed toast inside a shadow root so page CSS cannot affect it. A new toast replaces the current one.
 * `busy` shows the drafting animation and keeps it up (up to BUSY_MS) until the next toast replaces it;
 * a toast that replaces a busy one settles in place (the ring fades out), and `ok` adds a green check.
 */
export function showToast(message: string, doc: Document = document, ms = 8000, opts: { kind?: ToastKind } = {}): void {
  const busy = opts.kind === 'busy'
  const settle = wasBusy && !busy
  host?.remove()
  host = doc.createElement('div')
  const root = host.attachShadow({ mode: 'open' })
  const style = doc.createElement('style')
  style.textContent = STYLE
  const box = doc.createElement('div')
  box.className = ['box', busy && 'busy', settle && 'settle', opts.kind === 'ok' && 'ok'].filter(Boolean).join(' ')
  box.setAttribute('role', 'status')
  if (busy || settle) {
    const ring = doc.createElement('div')
    ring.className = 'ring'
    box.appendChild(ring)
  }
  const inner = doc.createElement('div')
  inner.className = 'inner'
  if (busy) {
    const dot = doc.createElement('span')
    dot.className = 'dot'
    dot.appendChild(doc.createElement('i'))
    inner.appendChild(dot)
  } else if (opts.kind === 'ok') {
    const check = doc.createElement('span')
    check.className = 'check'
    check.innerHTML = CHECK_SVG
    inner.appendChild(check)
  }
  const text = doc.createElement('span')
  text.textContent = message
  if (busy) text.className = 'shim'
  inner.appendChild(text)
  box.appendChild(inner)
  root.append(style, box)
  doc.documentElement.appendChild(host)
  wasBusy = busy
  const mine = host
  setTimeout(() => {
    mine.remove()
    if (host === mine) { host = null; wasBusy = false }
  }, busy ? BUSY_MS : ms)
}
