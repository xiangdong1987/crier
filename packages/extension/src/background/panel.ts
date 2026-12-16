import type { StorageArea } from './storage'

export interface SidePanelApi {
  open(o: { windowId: number }): Promise<void> | void
  setPanelBehavior?(o: { openPanelOnActionClick: boolean }): Promise<void> | void
}

/** Make the toolbar icon open the side panel. */
export async function enableActionClickOpens(sidePanel: SidePanelApi | undefined): Promise<void> {
  if (!sidePanel?.setPanelBehavior) return
  await sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
}

const WINDOW_KEY = 'lastWindowId'

/** Last focused window, cached in memory for synchronous reads and persisted so a restarted worker can restore it. */
export function createWindowTracker(area: StorageArea) {
  let id: number | undefined
  return {
    get: (): number | undefined => id,
    async set(windowId: number): Promise<void> {
      id = windowId
      await area.set({ [WINDOW_KEY]: windowId })
    },
    async load(): Promise<void> {
      const v = (await area.get(WINDOW_KEY))[WINDOW_KEY]
      if (id === undefined && typeof v === 'number') id = v
    },
  }
}

/**
 * Returns the notification click handler. It must call open() synchronously to keep the user gesture.
 * With no known window (cold worker) it does nothing; the toolbar icon still opens the panel.
 */
export function createNotificationClickHandler(getWindowId: () => number | undefined, sidePanel: SidePanelApi | undefined) {
  return (): void => {
    const windowId = getWindowId()
    if (windowId === undefined || !sidePanel) return
    try {
      void Promise.resolve(sidePanel.open({ windowId })).catch(() => {})
    } catch {
      // ignore
    }
  }
}
