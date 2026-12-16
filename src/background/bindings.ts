import type { StorageArea } from './storage'

export const BIND_WINDOW_MS = 10 * 60 * 1000
const KEY = 'bindings'

type Map = Record<string, { taskId: string; deadline: number }>

export function createBindings(area: StorageArea) {
  async function read(): Promise<Map> {
    return ((await area.get(KEY))[KEY] as Map | undefined) ?? {}
  }
  return {
    async bindTab(tabId: number, taskId: string, now: number): Promise<void> {
      const m = await read()
      m[String(tabId)] = { taskId, deadline: now + BIND_WINDOW_MS }
      await area.set({ [KEY]: m })
    },
    async claimTab(tabId: number, now: number): Promise<{ taskId: string; deadline: number } | null> {
      const m = await read()
      const b = m[String(tabId)]
      if (!b) return null
      if (now > b.deadline) {
        delete m[String(tabId)]
        await area.set({ [KEY]: m })
        return null
      }
      return b
    },
    async unbindTab(tabId: number): Promise<void> {
      const m = await read()
      if (!(String(tabId) in m)) return
      delete m[String(tabId)]
      await area.set({ [KEY]: m })
    },
  }
}

export type Bindings = ReturnType<typeof createBindings>
