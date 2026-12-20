import { browser } from 'wxt/browser'
import { t } from '../i18n'
import { runOnPage, type RunnerDeps } from '../content/runner'
import { showToast } from '../content/toast'
import { fillReplyHere, readStatusPost, trackContextTarget } from '../content/replyTarget'
import { boxStillHasNotes, readComposer, fillComposer, refillBox, trackComposeTarget, waitForComposer } from '../content/composer'
import { encodeForAi } from '../core/imageEncode'
import { xAdapter } from '../platforms/x/adapter'

async function encodeImage(url: string): Promise<string | null> {
  try {
    return await encodeForAi(await (await fetch(url)).blob())
  } catch {
    return null
  }
}

/** Hands the images to x-attach.content.ts (page world), the only place X accepts them; true once its tiles showed. */
function attachInPage(images: unknown[]): Promise<boolean> {
  return new Promise((resolve) => {
    const id = crypto.randomUUID()
    const done = (ok: boolean) => { clearTimeout(timer); window.removeEventListener('message', onReply); resolve(ok) }
    const onReply = (e: MessageEvent) => {
      if (e.source === window && e.data?.type === 'crier:attached' && e.data.id === id) done(e.data.ok === true)
    }
    const timer = setTimeout(() => done(false), 10_000)
    window.addEventListener('message', onReply)
    window.postMessage({ type: 'crier:attach', id, images }, location.origin)
  })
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
    browser.runtime.onMessage.addListener((msg: { type?: string; images?: { name: string; type: string; data: string }[]; text?: string; notes?: string; sourceUrl?: string; kind?: string; from?: string; to?: string; stats?: boolean; statusId?: string }, _sender, sendResponse) => {
      if (msg.type === 'crier:target') { sendResponse(readTarget(msg.stats === true)); return }
      if (msg.type === 'crier:readStatus' && typeof msg.statusId === 'string') {
        sendResponse(xAdapter.matches(location.href) ? readStatusPost(document, msg.statusId) : null)
        return
      }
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
      if (msg.type === 'crier:composeLoad' && typeof msg.text === 'string' && xAdapter.matches(location.href)) {
        const text = msg.text
        const images = Array.isArray(msg.images) ? msg.images : []
        const copy = () => navigator.clipboard.writeText(text).then(() => 'copied' as const, () => false as const)
        void (async () => {
          try {
            const c = await waitForComposer(document, 15_000)
            // The compose page is freshly opened: anything already in the box is the owner's own typing.
            if (!c || !boxStillHasNotes(c.box, '') || !fillComposer(c.box, text)) return sendResponse(await copy())
            if (images.length && !(await attachInPage(images))) return sendResponse(await copy())
            sendResponse(true)
          } catch {
            sendResponse(await copy())
          }
        })()
        return true
      }
      if (msg.type === 'crier:refill' && typeof msg.from === 'string' && typeof msg.to === 'string') {
        const ok = refillBox(document, msg.from, msg.to)
        if (ok) showToast(t('synced'), document, undefined, { kind: 'ok' })
        sendResponse(ok)
        return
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
