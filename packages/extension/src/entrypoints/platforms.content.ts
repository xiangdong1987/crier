import { browser } from 'wxt/browser'
import { runOnPage } from '../content/runner'
import { showToast } from '../content/toast'

export default defineContentScript({
  matches: [
    'https://x.com/*',
    'https://twitter.com/*',
    'https://www.reddit.com/*',
    'https://creator.xiaohongshu.com/*',
    'https://www.v2ex.com/*',
    'https://news.ycombinator.com/*',
  ],
  runAt: 'document_idle',
  allFrames: false,
  main() {
    void runOnPage({
      claim: () => browser.runtime.sendMessage({ type: 'tab:claim' }),
      markFilled: async (baseline) => {
        await browser.runtime.sendMessage({ type: 'tab:filled', baseline })
      },
      report: async (url) => {
        const r = await browser.runtime.sendMessage({ type: 'tab:published', url })
        return !!(r && r.ok)
      },
      copy: (text) => navigator.clipboard.writeText(text),
      image: async (index) => {
        const r = await browser.runtime.sendMessage({ type: 'tab:image', index })
        return r && r.ok ? { mime: r.mime, chunks: r.chunks } : null
      },
      toast: (m) => showToast(m),
      doc: document,
      now: () => Date.now(),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    })
  },
})
