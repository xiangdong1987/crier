import type { StorageArea } from './storage'

const KEY = 'token'
export const TOKEN_SCRIPT_ID = 'crier-dashboard-token'
export const TOKEN_SCRIPT_FILE = 'content-scripts/dashboard-token.js'

export function createTokenStore(area: StorageArea) {
  return {
    async get(): Promise<string | null> {
      const v = (await area.get(KEY))[KEY]
      return typeof v === 'string' && v ? v : null
    },
    async set(token: string): Promise<void> {
      await area.set({ [KEY]: token })
    },
    async clear(): Promise<void> {
      await area.remove(KEY)
    },
  }
}

function originOf(url: unknown): string {
  try {
    return typeof url === 'string' ? new URL(url).origin : ''
  } catch {
    return ''
  }
}

type TokenStore = ReturnType<typeof createTokenStore>

/** The token belongs to one backend: drop it when the API or dashboard origin changes (old/new are raw stored settings). */
export async function clearTokenIfOriginChanged(oldValue: unknown, newValue: unknown, store: TokenStore): Promise<void> {
  const o = (oldValue ?? {}) as { apiBaseUrl?: unknown; dashboardUrl?: unknown }
  const n = (newValue ?? {}) as { apiBaseUrl?: unknown; dashboardUrl?: unknown }
  const dash = (v: typeof o) => originOf(v.dashboardUrl) || originOf(v.apiBaseUrl)
  if (originOf(o.apiBaseUrl) !== originOf(n.apiBaseUrl) || dash(o) !== dash(n)) await store.clear()
}

export interface ScriptingApi {
  getRegisteredContentScripts(filter: { ids: string[] }): Promise<{ id: string }[]>
  unregisterContentScripts(filter: { ids: string[] }): Promise<void>
  registerContentScripts(scripts: Array<Record<string, unknown>>): Promise<void>
}

/** Register the token-capture script on the dashboard origin only. Call after the origin permission is granted. */
export async function registerTokenScript(scripting: ScriptingApi, originPattern: string): Promise<void> {
  const existing = await scripting.getRegisteredContentScripts({ ids: [TOKEN_SCRIPT_ID] })
  if (existing.length) await scripting.unregisterContentScripts({ ids: [TOKEN_SCRIPT_ID] })
  await scripting.registerContentScripts([
    {
      id: TOKEN_SCRIPT_ID,
      matches: [originPattern],
      js: [TOKEN_SCRIPT_FILE],
      runAt: 'document_idle',
      persistAcrossSessions: true,
    },
  ])
}
