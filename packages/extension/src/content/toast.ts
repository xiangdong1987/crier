let host: HTMLElement | null = null

/** How long a busy toast stays if nothing replaces it (the daemon gives up generating after 60 s). */
export const BUSY_MS = 90_000

const STYLE = `
.box{position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:320px;padding:10px 14px;display:flex;gap:10px;align-items:center;
  background:#111;color:#fff;font:13px/1.4 system-ui,sans-serif;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.3)}
.spin{flex:none;width:14px;height:14px;border-radius:50%;border:2px solid rgba(255,255,255,.25);border-top-color:#fff;animation:crier-spin .8s linear infinite}
@keyframes crier-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion: reduce){.spin{animation-duration:2.4s}}`

/**
 * Small fixed toast inside a shadow root so page CSS cannot affect it. A new toast replaces the current one.
 * `busy` adds a spinner and keeps it up (up to BUSY_MS) until the next toast replaces it.
 */
export function showToast(message: string, doc: Document = document, ms = 8000, opts: { busy?: boolean } = {}): void {
  host?.remove()
  host = doc.createElement('div')
  const root = host.attachShadow({ mode: 'open' })
  const style = doc.createElement('style')
  style.textContent = STYLE
  const box = doc.createElement('div')
  box.className = 'box'
  box.setAttribute('role', 'status')
  if (opts.busy) {
    const spin = doc.createElement('span')
    spin.className = 'spin'
    box.appendChild(spin)
  }
  const text = doc.createElement('span')
  text.textContent = message
  box.appendChild(text)
  root.append(style, box)
  doc.documentElement.appendChild(host)
  const mine = host
  setTimeout(() => {
    mine.remove()
    if (host === mine) host = null
  }, opts.busy ? BUSY_MS : ms)
}
