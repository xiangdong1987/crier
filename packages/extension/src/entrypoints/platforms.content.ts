import { browser } from 'wxt/browser'
import { runOnPage } from '../content/runner'
import { showToast } from '../content/toast'
import { fillReplyHere, trackContextTarget } from '../content/replyTarget'
import { xAdapter } from '../platforms/x/adapter'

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
    // Right-click replies (X only): the background asks for the post under the last right-click and shows toasts here.
    const readTarget = xAdapter.matches(location.href) ? trackContextTarget(document) : () => null
    browser.runtime.onMessage.addListener((msg: { type?: string; text?: string; sourceUrl?: string }, _sender, sendResponse) => {
      if (msg.type === 'crier:target') { sendResponse(readTarget()); return }
      if (msg.type === 'crier:fillReply' && typeof msg.text === 'string' && typeof msg.sourceUrl === 'string') {
        sendResponse(xAdapter.matches(location.href) && fillReplyHere(document, location.href, msg.sourceUrl, msg.text))
        return
      }
      if (msg.type === 'crier:toast' && typeof msg.text === 'string') { showToast(msg.text); sendResponse(true) }
    })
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
