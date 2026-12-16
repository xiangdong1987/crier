import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthError, NetworkError, RejectedError } from '../../core/source'
import { createMarketingBoardSource } from './client'

const settings = { apiBaseUrl: 'https://api.example.com', dashboardUrl: 'https://board.example.com', product: 'demo', pollMinutes: 5 }
const token = async () => 'tok'

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

afterEach(() => vi.unstubAllGlobals())

describe('marketing board client', () => {
  it('listTasks hits the board url with bearer header and maps posts', async () => {
    const f = vi.fn().mockResolvedValue(
      json(200, {
        code: 0,
        message: 'success',
        data: {
          posts: [
            { id: 'a', kind: 'REPLY', channel: 'x', draftText: 'hi', status: 'PENDING', expiresAt: 'e' },
            { id: 'b', kind: 'REPLY', channel: 'x', draftText: 'hi', status: 'PUBLISHED', expiresAt: 'e' },
          ],
          channels: [{ channel: 'x', publishEnabled: true }],
        },
      }),
    )
    vi.stubGlobal('fetch', f)
    const tasks = await createMarketingBoardSource(settings, token).listTasks()
    expect(tasks.map((t) => t.id)).toEqual(['a'])
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://api.example.com/api/marketing/board?product=demo')
    expect(init.headers.Authorization).toBe('Bearer tok')
  })

  it('401 -> AuthError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(401, { code: 401, data: null, message: 'no' })))
    await expect(createMarketingBoardSource(settings, token).listTasks()).rejects.toBeInstanceOf(AuthError)
  })

  it('400 -> RejectedError with backend message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(400, { code: 400, data: null, message: 'link taken' })))
    const p = createMarketingBoardSource(settings, token).reportLink('a', 'https://x.com/1')
    await expect(p).rejects.toBeInstanceOf(RejectedError)
    await expect(p).rejects.toThrow('link taken')
  })

  it('no token -> AuthError without request', async () => {
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    await expect(createMarketingBoardSource(settings, async () => null).listTasks()).rejects.toBeInstanceOf(AuthError)
    expect(f).not.toHaveBeenCalled()
  })

  it('editText omits title key when undefined, includes when given', async () => {
    const f = vi.fn().mockImplementation(async () => json(200, { code: 0, data: {}, message: 'ok' }))
    vi.stubGlobal('fetch', f)
    const s = createMarketingBoardSource(settings, token)
    await s.editText('a', 'body', undefined)
    expect(f.mock.calls[0][0]).toBe('https://api.example.com/api/marketing/posts/a/text')
    expect(f.mock.calls[0][1].method).toBe('PATCH')
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ finalText: 'body' })
    await s.editText('a', 'body', 'T')
    expect(JSON.parse(f.mock.calls[1][1].body)).toEqual({ finalText: 'body', title: 'T' })
  })

  it('markOpened/reject/reportLink use expected endpoints', async () => {
    const f = vi.fn().mockImplementation(async () => json(200, { code: 0, data: {}, message: 'ok' }))
    vi.stubGlobal('fetch', f)
    const s = createMarketingBoardSource(settings, token)
    await s.markOpened('a')
    await s.reject('a', 'nope')
    await s.reportLink('a', 'https://x.com/1')
    expect(f.mock.calls.map((c) => c[0])).toEqual([
      'https://api.example.com/api/marketing/posts/a/publish',
      'https://api.example.com/api/marketing/posts/a/reject',
      'https://api.example.com/api/marketing/posts/a/link',
    ])
    expect(JSON.parse(f.mock.calls[1][1].body)).toEqual({ reason: 'nope' })
    expect(JSON.parse(f.mock.calls[2][1].body)).toEqual({ url: 'https://x.com/1' })
  })

  it('fetch rejection -> NetworkError with cause', async () => {
    const boom = new TypeError('Failed to fetch')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(boom))
    const e = await createMarketingBoardSource(settings, token).listTasks().catch((x) => x)
    expect(e).toBeInstanceOf(NetworkError)
    expect(e.cause).toBe(boom)
  })

  it('every request carries a timeout signal; a timeout -> NetworkError', async () => {
    const f = vi.fn().mockRejectedValue(new DOMException('signal timed out', 'TimeoutError'))
    vi.stubGlobal('fetch', f)
    const e = await createMarketingBoardSource(settings, token).listTasks().catch((x) => x)
    expect(f.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
    expect(e).toBeInstanceOf(NetworkError)
  })

  it('a stalled request is aborted after 20 s', async () => {
    vi.useFakeTimers()
    try {
      let seen: AbortSignal | undefined
      vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => {
        seen = init.signal ?? undefined
        return new Promise(() => {})
      }))
      void createMarketingBoardSource(settings, token).listTasks().catch(() => {})
      await vi.advanceTimersByTimeAsync(19_999)
      expect(seen?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(2)
      expect(seen?.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('5xx -> plain Error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(500, { code: 500, data: null, message: 'boom' })))
    const e = await createMarketingBoardSource(settings, token).listTasks().catch((x) => x)
    expect(e).toBeInstanceOf(Error)
    expect(e).not.toBeInstanceOf(AuthError)
    expect(e).not.toBeInstanceOf(RejectedError)
    expect(e).not.toBeInstanceOf(NetworkError)
    expect(e.message).toBe('boom')
  })

  it.each([
    ['non-JSON body', () => new Response('<html>', { status: 200 })],
    ['empty body', () => new Response('', { status: 200 })],
    ['data null', () => json(200, { code: 0, data: null, message: 'ok' })],
    ['posts missing', () => json(200, { code: 0, data: { channels: [] }, message: 'ok' })],
  ])('200 %s -> Unexpected response', async (_n, mk) => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => mk()))
    await expect(createMarketingBoardSource(settings, token).listTasks()).rejects.toThrow(
      'Unexpected response from task source',
    )
  })
})
