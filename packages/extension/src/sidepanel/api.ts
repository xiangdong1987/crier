import { browser } from 'wxt/browser'
import type { Msg } from '../background/messages'
import { loadSettings } from '../core/settings'

export const send = (msg: Msg): Promise<unknown> => browser.runtime.sendMessage(msg)
export const getSettings = loadSettings
export const openSettings = (): void => void browser.runtime.openOptionsPage()

/** Call `cb` whenever the background stores a new task snapshot; returns the unsubscribe function. */
export function watchSnapshot(cb: () => void): () => void {
  const listener = (changes: Record<string, unknown>) => {
    if ('snapshot' in changes) cb()
  }
  browser.storage.session.onChanged.addListener(listener)
  return () => browser.storage.session.onChanged.removeListener(listener)
}
