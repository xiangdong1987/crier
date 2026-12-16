import { describe, expect, it, vi } from 'vitest'
import { memoryArea } from './testing'
import { createTokenStore, registerTokenScript, TOKEN_SCRIPT_ID } from './token'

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
