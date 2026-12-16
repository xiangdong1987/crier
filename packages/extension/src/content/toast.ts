let host: HTMLElement | null = null

/** Small fixed toast inside a shadow root so page CSS cannot affect it. */
export function showToast(message: string, doc: Document = document, ms = 8000): void {
  host?.remove()
  host = doc.createElement('div')
  const root = host.attachShadow({ mode: 'open' })
  const box = doc.createElement('div')
  box.textContent = message
  box.setAttribute(
    'style',
    'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:320px;padding:10px 14px;' +
      'background:#111;color:#fff;font:13px/1.4 system-ui,sans-serif;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.3)',
  )
  root.appendChild(box)
  doc.documentElement.appendChild(host)
  const mine = host
  setTimeout(() => {
    mine.remove()
    if (host === mine) host = null
  }, ms)
}
