import { browser } from 'wxt/browser'
import type { Msg } from '../background/messages'
import { loadSettings } from '../core/settings'

export const send = (msg: Msg): Promise<unknown> => browser.runtime.sendMessage(msg)
export const getSettings = loadSettings
export const openSettings = (): void => void browser.runtime.openOptionsPage()
