import { browser } from 'wxt/browser'
import { createBindings } from '../background/bindings'
import { createNotificationClickHandler, createWindowTracker, enableActionClickOpens, type SidePanelApi } from '../background/panel'
import { createSerialRunner } from '../background/serial'
import { createMessageHandler, type Msg } from '../background/messages'
import { pollOnce, type PollStore, type Snapshot } from '../background/poller'
import { clearTokenIfOriginChanged, createTokenStore, registerTokenScript } from '../background/token'
import { loadSettings, originPattern } from '../core/settings'
import { createMarketingBoardSource } from '../sources/marketing-board/client'

const ALARM = 'crier-poll'
const local = browser.storage.local
const session = browser.storage.session

const tokenStore = createTokenStore(local)
const bindings = createBindings(session)
const windows = createWindowTracker(session)
const sidePanel = (browser as unknown as { sidePanel?: SidePanelApi }).sidePanel

async function onBrowserStart() {
  await enableActionClickOpens(sidePanel).catch(() => {})
  await schedule()
  await refresh()
}

async function getSource() {
  const settings = await loadSettings()
  return settings ? createMarketingBoardSource(settings, () => tokenStore.get()) : null
}

const pollStore: PollStore = {
  async getSeen() {
    return ((await local.get('seenIds')).seenIds as string[] | undefined) ?? []
  },
  setSeen: (ids) => local.set({ seenIds: ids }),
  async getSnapshot() {
    return ((await session.get('snapshot')).snapshot as Snapshot | undefined) ?? { tasks: [], authError: false }
  },
  setSnapshot: (s) => session.set({ snapshot: s }),
  clearToken: () => tokenStore.clear(),
}

const refresh = createSerialRunner(doRefresh)

async function doRefresh() {
  const source = await getSource()
  if (!source) return
  await pollOnce(
    source,
    pollStore,
    async (n) => {
      await browser.notifications.create({
        type: 'basic',
        iconUrl: browser.runtime.getURL('/icon/128.png' as never),
        title: n.title,
        message: n.message,
      })
    },
    (text) => browser.action.setBadgeText({ text }),
    Date.now(),
  )
}

async function schedule() {
  const settings = await loadSettings()
  if (!settings) return
  await browser.alarms.create(ALARM, { periodInMinutes: settings.pollMinutes })
  const pattern = originPattern(settings.dashboardUrl)
  if (await browser.permissions.contains({ origins: [pattern] })) {
    await registerTokenScript(browser.scripting as never, pattern)
  }
}

export default defineBackground(() => {
  const handle = createMessageHandler({
    getSource,
    getSnapshot: () => pollStore.getSnapshot(),
    refresh,
    bindings,
    saveToken: (t) => tokenStore.set(t),
    openTab: async (url) => (await browser.tabs.create({ url })).id,
    now: () => Date.now(),
  })

  browser.runtime.onMessage.addListener((msg: Msg, sender, sendResponse) => {
    handle(msg, sender).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }))
    return true
  })

  browser.tabs.onRemoved.addListener((tabId) => void bindings.unbindTab(tabId).catch(() => {}))

  browser.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARM) void refresh().catch(() => {})
  })
  void windows.load().catch(() => {})
  void browser.windows.getLastFocused().then((w) => (w.id === undefined ? undefined : windows.set(w.id))).catch(() => {})
  browser.windows.onFocusChanged.addListener((id) => {
    if (id !== browser.windows.WINDOW_ID_NONE) void windows.set(id).catch(() => {})
  })
  browser.notifications.onClicked.addListener(createNotificationClickHandler(() => windows.get(), sidePanel))
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return
    const { oldValue, newValue } = changes.settings
    void clearTokenIfOriginChanged(oldValue, newValue, tokenStore).then(schedule).then(refresh).catch(() => {})
  })
  browser.runtime.onInstalled.addListener(() => void onBrowserStart().catch(() => {}))
  browser.runtime.onStartup.addListener(() => void onBrowserStart().catch(() => {}))
})
