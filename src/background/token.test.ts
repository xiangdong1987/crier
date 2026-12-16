import { describe, expect, it, vi } from 'vitest'
import { memoryArea } from './testing'
import { clearTokenIfOriginChanged, createTokenStore, registerTokenScript, TOKEN_SCRIPT_ID } from './token'

describe('token store', () => {
  it('set / get / clear', async () => {
    const t = createTokenStore(memoryArea())
    expect(await t.get()).toBeNull()
    await t.set('abc')
    expect(await t.get()).toBe('abc')
    await t.clear()
    expect(await t.get()).toBeNull()
  })
})

describe('clearTokenIfOriginChanged', () => {
  const base = { apiBaseUrl: 'https://api.example.com', dashboardUrl: 'https://board.example.com', product: 'p', pollMinutes: 5 }
  async function after(oldV: unknown, newV: unknown) {
    const t = createTokenStore(memoryArea())
    await t.set('abc')
    await clearTokenIfOriginChanged(oldV, newV, t)
    return t.get()
  }
  it('clears the token when the API origin changes', async () => {
    expect(await after(base, { ...base, apiBaseUrl: 'https://other.example.com' })).toBeNull()
  })
  it('clears the token when the dashboard origin changes', async () => {
    expect(await after(base, { ...base, dashboardUrl: 'https://board2.example.com' })).toBeNull()
  })
  it('keeps the token when only other fields or paths change', async () => {
    expect(await after(base, { ...base, apiBaseUrl: 'https://api.example.com/v2/', pollMinutes: 10, product: 'q' })).toBe('abc')
  })
  it('clears the token when settings are removed', async () => {
    expect(await after(base, undefined)).toBeNull()
  })
})

describe('registerTokenScript', () => {
  it('registers on the dashboard origin only, replacing an existing registration', async () => {
    const scripting = {
      getRegisteredContentScripts: vi.fn(async () => [{ id: TOKEN_SCRIPT_ID }]),
      unregisterContentScripts: vi.fn(async () => {}),
      registerContentScripts: vi.fn(async () => {}),
    }
    await registerTokenScript(scripting, 'https://board.example.com/*')
    expect(scripting.unregisterContentScripts).toHaveBeenCalledWith({ ids: [TOKEN_SCRIPT_ID] })
    const arg = (scripting.registerContentScripts.mock.calls as unknown[][])[0][0] as { matches: string[] }[]
    expect(arg[0].matches).toEqual(['https://board.example.com/*'])
  })
  it('does not unregister when nothing is registered', async () => {
    const scripting = {
      getRegisteredContentScripts: vi.fn(async () => []),
      unregisterContentScripts: vi.fn(async () => {}),
      registerContentScripts: vi.fn(async () => {}),
    }
    await registerTokenScript(scripting, 'https://b.example.com/*')
    expect(scripting.unregisterContentScripts).not.toHaveBeenCalled()
  })
})
