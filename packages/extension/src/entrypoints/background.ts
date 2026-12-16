import { browser } from 'wxt/browser'
import { createBindings } from '../background/bindings'
import { createNotificationClickHandler, createWindowTracker, enableActionClickOpens, type SidePanelApi } from '../background/panel'
import { createSerialRunner } from '../background/serial'
import { createMessageHandler, type Msg } from '../background/messages'
import { applySnapshot, type SnapshotStore, type Snapshot } from '../background/poller'
import { createDaemonConnection, type ConnectionDeps } from '../connection/client'
import { createDaemonSource } from '../core/source'
import type { StoredTask } from '@crier/protocol'

/** Wakes the worker to retry the daemon if it was suspended while offline (timers die with the worker). */
const RECONNECT_ALARM = 'crier-reconnect'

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

  const source = createDaemonSource(conn, async () => (await getSnapshot()).tasks)

  async function refresh() {
    await conn.connect()
    await storeLatest()
  }

  async function onBrowserStart() {
    await enableActionClickOpens(sidePanel).catch(() => {})
    await browser.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 })
  }

  const handle = createMessageHandler({
    source,
    conn,
    getSnapshot,
    refresh,
    bindings,
    openTab: async (url) => (await browser.tabs.create({ url })).id,
    now: () => Date.now(),
    extensionOrigin: browser.runtime.getURL('/' as never),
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
