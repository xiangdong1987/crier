import { AuthError, NetworkError, RejectedError, type TaskSource } from '../../core/source'
import type { Settings } from '../../core/settings'
import type { Task } from '../../core/task'
import { mapPost, type BoardChannel, type BoardPost } from './map'

const TIMEOUT_MS = 20_000

interface Envelope<T> {
  code: number
  data: T
  message: string
}

export function createMarketingBoardSource(settings: Settings, getToken: () => Promise<string | null>): TaskSource {
  const base = `${settings.apiBaseUrl.replace(/\/+$/, '')}/api/marketing`

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = await getToken()
    if (!token) throw new AuthError('not signed in')
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    // Bounds the whole request including the body read, so a stalled backend cannot block the serial refresh.
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(new DOMException('request timed out', 'TimeoutError')), TIMEOUT_MS)
    let res: Response
    let env: Partial<Envelope<T>> = {}
    try {
      try {
        res = await fetch(`${base}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: ctrl.signal,
        })
      } catch (e) {
        throw new NetworkError('network request failed', { cause: e })
      }
      try {
        env = (await res.json()) as Envelope<T>
      } catch (e) {
        if (ctrl.signal.aborted) throw new NetworkError('network request failed', { cause: e })
        // non-JSON body
      }
    } finally {
      clearTimeout(timer)
    }
    if (res.status === 401) throw new AuthError(env.message ?? 'unauthorized')
    if (res.status >= 400 && res.status < 500) throw new RejectedError(env.message ?? `HTTP ${res.status}`)
    if (!res.ok) throw new Error(env.message ?? `HTTP ${res.status}`)
    return env.data as T
  }

  const post = (id: string, action: string) => `/posts/${encodeURIComponent(id)}/${action}`

  return {
    async listTasks(): Promise<Task[]> {
      const data = await call<{ posts?: BoardPost[]; channels?: BoardChannel[] } | null | undefined>(
        'GET',
        `/board?product=${encodeURIComponent(settings.product)}`,
      )
      if (!data || !Array.isArray(data.posts)) throw new Error('Unexpected response from task source')
      return data.posts
        .map((p) => mapPost(p, data.channels ?? [], settings.dashboardUrl))
        .filter((t): t is Task => t !== null)
    },
    async markOpened(id) {
      await call('POST', post(id, 'publish'))
    },
    async reject(id, reason) {
      await call('POST', post(id, 'reject'), reason === undefined ? {} : { reason })
    },
    async editText(id, body, title) {
      await call('PATCH', post(id, 'text'), title === undefined ? { finalText: body } : { finalText: body, title })
    },
    async reportLink(id, url) {
      await call('POST', post(id, 'link'), { url })
    },
  }
}
