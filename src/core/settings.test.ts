import { beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing'
import {
  loadSettings,
  normalizeSettings,
  originPattern,
  saveSettings,
  validateSettings,
} from './settings'

describe('normalizeSettings', () => {
  it('strips trailing slashes', () => {
    const s = normalizeSettings({ apiBaseUrl: 'https://api.example.com//', dashboardUrl: 'https://d.example.com/board/', product: 'p' })
    expect(s.apiBaseUrl).toBe('https://api.example.com')
    expect(s.dashboardUrl).toBe('https://d.example.com/board')
  })
  it('dashboardUrl defaults to apiBaseUrl', () => {
    const s = normalizeSettings({ apiBaseUrl: 'https://api.example.com/', product: 'p' })
    expect(s.dashboardUrl).toBe('https://api.example.com')
  })
  it('pollMinutes defaults to 5 and clamps to 1..60', () => {
    expect(normalizeSettings({}).pollMinutes).toBe(5)
    expect(normalizeSettings({ pollMinutes: 0 }).pollMinutes).toBe(1)
    expect(normalizeSettings({ pollMinutes: 999 }).pollMinutes).toBe(60)
    expect(normalizeSettings({ pollMinutes: 10 }).pollMinutes).toBe(10)
  })
})

describe('validateSettings', () => {
  const ok = normalizeSettings({ apiBaseUrl: 'https://api.example.com', product: 'p' })
  it('accepts valid settings', () => {
    expect(validateSettings(ok)).toEqual([])
  })
  it('rejects non-http(s) urls', () => {
    expect(validateSettings({ ...ok, apiBaseUrl: 'ftp://x.y' })).toContain('apiBaseUrl.invalid')
    expect(validateSettings({ ...ok, apiBaseUrl: '' })).toContain('apiBaseUrl.invalid')
    expect(validateSettings({ ...ok, dashboardUrl: 'javascript:alert(1)' })).toContain('dashboardUrl.invalid')
  })
  it('rejects empty product', () => {
    expect(validateSettings({ ...ok, product: '  ' })).toContain('product.required')
  })
})

describe('originPattern', () => {
  it('builds a match pattern', () => {
    expect(originPattern('http://localhost:5273/marketing')).toBe('http://localhost:5273/*')
    expect(originPattern('https://a.b/')).toBe('https://a.b/*')
  })
})

describe('storage', () => {
  beforeEach(() => fakeBrowser.reset())
  it('returns null when nothing saved', async () => {
    expect(await loadSettings()).toBeNull()
  })
  it('round-trips', async () => {
    const s = normalizeSettings({ apiBaseUrl: 'https://api.example.com', product: 'p', pollMinutes: 7 })
    await saveSettings(s)
    expect(await loadSettings()).toEqual(s)
  })
})
