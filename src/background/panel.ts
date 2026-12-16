export interface SidePanelApi {
  open(o: { windowId: number }): Promise<void> | void
}

/** Returns the notification click handler. It must call open() synchronously to keep the user gesture. */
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
