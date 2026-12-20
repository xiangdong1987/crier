import { browser } from 'wxt/browser'
import { createBindings } from '../background/bindings'
import { createNotificationClickHandler, createWindowTracker, enableActionClickOpens, type SidePanelApi } from '../background/panel'
import { createSerialRunner } from '../background/serial'
import { createMessageHandler, type Msg } from '../background/messages'
import { applySnapshot, type SnapshotStore, type Snapshot } from '../background/snapshot'
import { createReplyMenu, type ReplyTarget } from '../background/replyMenu'
import { createComposeMenu } from '../background/composeMenu'
import { createPanelCompose } from '../background/panelCompose'
import { createAnalyzer } from '../background/analyzer'
import { t } from '../i18n'
import { createDaemonConnection, type ConnectionDeps } from '../connection/client'
import { createDaemonSource } from '../core/source'
import type { StoredTask } from '@crier/protocol'

/** Wakes the worker to retry the daemon if it was suspended while offline (timers die with the worker). */
const RECONNECT_ALARM = 'crier-reconnect'
const REPLY_MENU = 'crier-reply'
const COMPOSE_MENU = 'crier-compose'
const ANALYZE_MENU = 'crier-analyze'
const X_PAGES = ['https://x.com/*', 'https://twitter.com/*']

// Everything runs inside main(): WXT imports this module at build time in Node.
export default defineBackground(() => {
  const local = browser.storage.local
  const session = browser.storage.session

  const bindings = createBindings(session)
  const windows = createWindowTracker(session)
  const sidePanel = (browser as unknown as { sidePanel?: SidePanelApi }).sidePanel

  const conn = createDaemonConnection({
    storage: local,
    WebSocketImpl: WebSocket as unknown as ConnectionDeps['WebSocketImpl'],
    extensionId: browser.runtime.id,
    fetch: (url, init) => fetch(url, init),
    setTimer: (fn, ms) => {
      const h = setTimeout(fn, ms)
      return () => clearTimeout(h)
    },
  })

  async function getSnapshot(): Promise<Snapshot> {
    return ((await session.get('snapshot')).snapshot as Snapshot | undefined) ?? { tasks: [] }
  }

  const snapshotStore: SnapshotStore = {
    async getSeen() {
      return ((await local.get('seenIds')).seenIds as string[] | undefined) ?? []
    },
    setSeen: (ids) => local.set({ seenIds: ids }),
    setSnapshot: (s) => session.set({ snapshot: s }),
  }

  let latest: StoredTask[] | null = null
  const storeLatest = createSerialRunner(async () => {
    if (!latest) return
    await applySnapshot(
      latest,
      snapshotStore,
      async (n) => {
        await browser.notifications.create({
          type: 'basic',
          iconUrl: browser.runtime.getURL('/icon/128.png' as never),
          title: n.title,
          message: n.message,
        })
      },
      (text) => browser.action.setBadgeText({ text }),
    )
  })

  conn.onSnapshot((tasks) => {
    latest = tasks
    void storeLatest()
  })
  conn.onState((state) => {
    if (state === 'unpaired' || state === 'bad_key') {
      latest = []
      void storeLatest()
    }
    void session.set({ connState: state }).catch(() => {})
  })

  const source = createDaemonSource(conn)

  async function refresh() {
    await conn.connect()
    await storeLatest()
  }

  async function onBrowserStart() {
    await enableActionClickOpens(sidePanel).catch(() => {})
    await browser.contextMenus.removeAll()
    browser.contextMenus.create({
      id: REPLY_MENU, title: t('menuReply'), contexts: ['all'],
      documentUrlPatterns: X_PAGES,
    })
    browser.contextMenus.create({
      id: COMPOSE_MENU, title: t('menuCompose'), contexts: ['editable'],
      documentUrlPatterns: X_PAGES,
    })
    browser.contextMenus.create({
      id: ANALYZE_MENU, title: t('menuAnalyze'), contexts: ['all'],
      documentUrlPatterns: X_PAGES,
    })
    await browser.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 })
  }

  const waitLoaded = (tabId: number, timeoutMs: number) => new Promise<boolean>((resolve) => {
    let done = false
    const finish = (v: boolean) => {
      if (done) return
      done = true
      clearTimeout(timer)
      browser.tabs.onUpdated.removeListener(onUpdated)
      resolve(v)
    }
    const onUpdated = (id: number, change: { status?: string }) => {
      if (id === tabId && change.status === 'complete') finish(true)
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    browser.tabs.onUpdated.addListener(onUpdated)
    browser.tabs.get(tabId).then((tab) => { if (tab.status === 'complete') finish(true) }, () => finish(false))
  })

  const panelCompose = createPanelCompose({
    connected: () => conn.state() === 'connected',
    supports: (f) => conn.supports(f),
    draftPost: (req) => conn.draftPost(req),
    openTab: async (url) => (await browser.tabs.create({ url })).id,
    waitLoaded,
    load: (tabId, req) => browser.tabs.sendMessage(tabId, { type: 'crier:composeLoad', ...req }) as Promise<true | 'copied' | false>,
    setTimer: (fn, ms) => {
      const h = setTimeout(fn, ms)
      return () => clearTimeout(h)
    },
    newId: () => crypto.randomUUID(),
  })

  const toast = async (tabId: number, text: string, kind?: 'busy' | 'ok') => {
    const shown = await browser.tabs.sendMessage(tabId, { type: 'crier:toast', text, kind }).catch(() => false)
    if (shown !== true) {
      await browser.notifications.create({
        type: 'basic', iconUrl: browser.runtime.getURL('/icon/128.png' as never), title: 'Crier', message: text,
      }).catch(() => {})
    }
  }

  const analyzer = createAnalyzer({
    connected: () => conn.state() === 'connected',
    supports: (f) => conn.supports(f),
    analyzePost: (req) => conn.analyzePost(req),
    getTarget: (tabId) => browser.tabs.sendMessage(tabId, { type: 'crier:target', stats: true }) as Promise<ReplyTarget | null>,
    toast,
    openTab: async (url) => (await browser.tabs.create({ url, active: false })).id,
    waitLoaded,
    readStatus: (tabId, statusId) => browser.tabs.sendMessage(tabId, { type: 'crier:readStatus', statusId }) as Promise<ReplyTarget | null>,
    closeTab: async (tabId) => { await browser.tabs.remove(tabId) },
    setTimer: (fn, ms) => {
      const h = setTimeout(fn, ms)
      return () => clearTimeout(h)
    },
    newId: () => crypto.randomUUID(),
  })

  const handle = createMessageHandler({
    source,
    conn,
    getSnapshot,
    refresh,
    bindings,
    openTab: async (url) => (await browser.tabs.create({ url })).id,
    now: () => Date.now(),
    extensionOrigin: browser.runtime.getURL('/' as never),
    compose: panelCompose,
    analyze: analyzer,
    refill: async (tabId, from, to) =>
      (await browser.tabs.sendMessage(tabId, { type: 'crier:refill', from, to }).catch(() => false)) === true,
  })

  const replyMenu = createReplyMenu({
    getTarget: (tabId) => browser.tabs.sendMessage(tabId, { type: 'crier:target' }) as Promise<ReplyTarget | null>,
    toast,
    draftReply: (req) => conn.draftReply(req),
    openTask: (id) => handle.openTask(id),
    fillHere: async (tabId, sourceUrl, body) => {
      const r = (await browser.tabs.sendMessage(tabId, { type: 'crier:fillReply', sourceUrl, text: body })) as { baseline?: unknown } | null
      return r && Array.isArray(r.baseline) ? (r.baseline as string[]) : null
    },
    adoptTab: async (tabId, taskId, sourceUrl, baseline) => {
      await source.markOpened(taskId)
      await refresh()
      await bindings.bindTab(tabId, taskId, Date.now())
      await bindings.markFilled(tabId, sourceUrl, baseline, Date.now())
      await browser.tabs.sendMessage(tabId, { type: 'crier:watch' })
    },
    newId: () => crypto.randomUUID(),
  })
  const composeMenu = createComposeMenu({
    read: (tabId) => browser.tabs.sendMessage(tabId, { type: 'crier:composeRead' }) as Promise<{ notes: string; images: string[]; skipped: number } | null>,
    connected: () => conn.state() === 'connected',
    supports: (f) => conn.supports(f),
    draftPost: (req) => conn.draftPost(req),
    fill: (tabId, text, notes) => browser.tabs.sendMessage(tabId, { type: 'crier:composeFill', text, notes }) as Promise<true | 'copied' | false>,
    openTab: async (url) => { await browser.tabs.create({ url }) },
    toast,
    newId: () => crypto.randomUUID(),
    setTimer: (fn, ms) => {
      const h = setTimeout(fn, ms)
      return () => clearTimeout(h)
    },
  })
  conn.onDraftDone((m) => {
    void replyMenu.onDone(m).catch(() => {})
    void composeMenu.onDone(m).catch(() => {})
    panelCompose.onDone(m)
    analyzer.onDone(m)
  })
  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (tab?.id === undefined) return
    if (info.menuItemId === REPLY_MENU) void replyMenu.onClick(tab.id).catch(() => {})
    else if (info.menuItemId === COMPOSE_MENU) void composeMenu.onClick(tab.id).catch(() => {})
    else if (info.menuItemId === ANALYZE_MENU) void analyzer.onMenu(tab.id).catch(() => {})
  })

  browser.runtime.onMessage.addListener((msg: Msg, sender, sendResponse) => {
    handle(msg, sender).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }))
    return true
  })

  browser.tabs.onRemoved.addListener((tabId) => void bindings.unbindTab(tabId).catch(() => {}))

  void windows.load().catch(() => {})
  void browser.windows.getLastFocused().then((w) => (w.id === undefined ? undefined : windows.set(w.id))).catch(() => {})
  browser.windows.onFocusChanged.addListener((id) => {
    if (id !== browser.windows.WINDOW_ID_NONE) void windows.set(id).catch(() => {})
  })
  browser.notifications.onClicked.addListener(createNotificationClickHandler(() => windows.get(), sidePanel))
  browser.alarms.onAlarm.addListener((a) => {
    if (a.name === RECONNECT_ALARM) void conn.connect().catch(() => {})
  })
  browser.runtime.onInstalled.addListener(() => void onBrowserStart().catch(() => {}))
  browser.runtime.onStartup.addListener(() => void onBrowserStart().catch(() => {}))
  // The daemon's 20 s ping keeps this worker alive while connected; connect whenever the worker starts.
  void conn.connect().catch(() => {})
})
