import { browser } from 'wxt/browser'

export interface Settings {
  apiBaseUrl: string
  dashboardUrl: string
  product: string
  pollMinutes: number
}

const KEY = 'settings'

function stripSlash(u: string): string {
  return u.trim().replace(/\/+$/, '')
}

export function normalizeSettings(input: Partial<Settings>): Settings {
  const apiBaseUrl = stripSlash(input.apiBaseUrl ?? '')
  const dashboardUrl = stripSlash(input.dashboardUrl ?? '') || apiBaseUrl
  const raw = Number(input.pollMinutes ?? 5)
  const pollMinutes = Number.isFinite(raw) ? Math.min(60, Math.max(1, Math.round(raw))) : 5
  return { apiBaseUrl, dashboardUrl, product: (input.product ?? '').trim(), pollMinutes }
}

function isHttpUrl(u: string): boolean {
  try {
    const p = new URL(u).protocol
    return p === 'http:' || p === 'https:'
  } catch {
    return false
  }
}

export function validateSettings(s: Settings): string[] {
  const errors: string[] = []
  if (!isHttpUrl(s.apiBaseUrl)) errors.push('apiBaseUrl.invalid')
  if (!isHttpUrl(s.dashboardUrl)) errors.push('dashboardUrl.invalid')
  if (!s.product.trim()) errors.push('product.required')
  return errors
}

export async function loadSettings(): Promise<Settings | null> {
  const r = await browser.storage.local.get(KEY)
  const v = r[KEY] as Partial<Settings> | undefined
  return v ? normalizeSettings(v) : null
}

export async function saveSettings(s: Settings): Promise<void> {
  await browser.storage.local.set({ [KEY]: s })
}

export function originPattern(url: string): string {
  return `${new URL(url).origin}/*`
}
