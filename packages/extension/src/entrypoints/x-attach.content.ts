import { parseAttach, runAttach } from '../content/xAttach'

// The page's own world: X only accepts a files change from here. The isolated script posts `crier:attach`.
export default defineContentScript({
  matches: ['https://x.com/*', 'https://twitter.com/*'],
  world: 'MAIN',
  runAt: 'document_idle',
  main() {
    window.addEventListener('message', (event) => {
      if (event.source !== window) return
      const msg = parseAttach(event.data)
      if (!msg) return
      void runAttach(document, msg.images).then((ok) => {
        window.postMessage({ type: 'crier:attached', id: msg.id, ok }, location.origin)
      })
    })
  },
})
