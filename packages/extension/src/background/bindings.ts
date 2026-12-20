import type { StorageArea } from './storage'

export const BIND_WINDOW_MS = 10 * 60 * 1000
const KEY = 'bindings'

export interface Binding {
  taskId: string
  deadline: number
  /** Set by the first page load that filled (or copied); later loads in this tab skip filling. */
  filled?: boolean
  startUrl?: string
  baseline?: string[]
}

type Map = Record<string, Binding>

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
    async claimTab(tabId: number, now: number): Promise<Binding | null> {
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
    /** Record the first fill in this tab; later calls keep the first state. */
    async markFilled(tabId: number, startUrl: string, baseline: string[], now: number): Promise<void> {
      const m = await read()
      const b = m[String(tabId)]
      if (!b || now > b.deadline || b.filled) return
      m[String(tabId)] = { ...b, filled: true, startUrl, baseline }
      await area.set({ [KEY]: m })
    },
    /** Tabs bound to that task whose window has not run out. */
    async tabsFor(taskId: string, now: number): Promise<number[]> {
      const m = await read()
      return Object.entries(m).filter(([, b]) => b.taskId === taskId && now <= b.deadline).map(([id]) => Number(id))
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
