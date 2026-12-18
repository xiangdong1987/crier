import { browser } from 'wxt/browser'
import { runOnPage, type RunnerDeps } from '../content/runner'
import { showToast } from '../content/toast'
import { fillReplyHere, trackContextTarget } from '../content/replyTarget'
import { boxStillHasNotes, fitImage, readComposer, fillComposer, trackComposeTarget } from '../content/composer'
import { xAdapter } from '../platforms/x/adapter'

/** Re-encodes an attachment preview as JPEG within the daemon's size limit; null when it cannot be made to fit. */
async function encodeImage(url: string): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(await (await fetch(url)).blob())
    try {
      const natural = Math.max(bitmap.width, bitmap.height)
      return await fitImage(natural, async (maxSide, quality) => {
        const k = Math.min(1, maxSide / natural)
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(bitmap.width * k))
        canvas.height = Math.max(1, Math.round(bitmap.height * k))
        const ctx = canvas.getContext('2d')
        if (ctx) {
          // JPEG has no alpha: transparent pixels would turn black.
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        }
        return canvas.toDataURL('image/jpeg', quality).split(',')[1] ?? ''
      })
    } finally {
      bitmap.close()
    }
  } catch {
    return null
  }
}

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
    const deps: RunnerDeps = {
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
    }
    void runOnPage(deps)
    // Right-click replies (X only): the background asks for the post under the last right-click and shows toasts here.
    const readTarget = xAdapter.matches(location.href) ? trackContextTarget(document) : () => null
    const composeTarget = xAdapter.matches(location.href) ? trackComposeTarget(document) : () => null
    browser.runtime.onMessage.addListener((msg: { type?: string; text?: string; notes?: string; sourceUrl?: string; kind?: string }, _sender, sendResponse) => {
      if (msg.type === 'crier:target') { sendResponse(readTarget()); return }
      if (msg.type === 'crier:composeRead') {
        const c = composeTarget()
        if (!c) { sendResponse(null); return }
        const { notes, imageUrls } = readComposer(c)
        void Promise.all(imageUrls.map(encodeImage)).then((all) => {
          const images = all.filter((b): b is string => !!b)
          sendResponse({ notes, images, skipped: all.length - images.length })
        })
        return true
      }
      if (msg.type === 'crier:composeFill' && typeof msg.text === 'string') {
        const text = msg.text
        const c = composeTarget()
        // Typing since the notes were read wins over the AI's post: it goes to the clipboard instead.
        if (c && boxStillHasNotes(c.box, msg.notes ?? '') && fillComposer(c.box, text)) { sendResponse(true); return }
        navigator.clipboard.writeText(text).then(() => sendResponse('copied'), () => sendResponse(false))
        return true
      }
      if (msg.type === 'crier:fillReply' && typeof msg.text === 'string' && typeof msg.sourceUrl === 'string') {
        const filled = xAdapter.matches(location.href) && fillReplyHere(document, location.href, msg.sourceUrl, msg.text)
        sendResponse(filled ? { baseline: [...xAdapter.baselineLinks(document)] } : null)
        return
      }
      // The background bound this tab to the task it just filled here: watch for the post like a freshly opened tab.
      if (msg.type === 'crier:watch') { void runOnPage(deps); sendResponse(true); return }
      if (msg.type === 'crier:toast' && typeof msg.text === 'string') {
        showToast(msg.text, document, undefined, { kind: msg.kind === 'busy' || msg.kind === 'ok' ? msg.kind : undefined })
        sendResponse(true)
      }
    })
  },
})
