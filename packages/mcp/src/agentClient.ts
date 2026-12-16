import WebSocket from 'ws'

export interface AgentClient {
  call(method: string, params?: unknown): Promise<unknown>
  close(): void
  /** True once the connection has failed or closed; a closed client cannot be reused. */
  isClosed(): boolean
}

interface Pending { resolve(v: unknown): void; reject(e: Error): void; timer: NodeJS.Timeout }

/** One /agent connection to the local daemon. Sends no Origin header (the daemon rejects any). */
export function createAgentClient(port: number, localToken: string, timeoutMs = 10_000): AgentClient {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/agent`, { headers: { Authorization: `Bearer ${localToken}` } })
  const pending = new Map<number, Pending>()
  let nextId = 0
  let failure: Error | null = null

  const opened = new Promise<void>((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('close', () => reject(failure ?? new Error('connection to crier daemon closed')))
  })
  opened.catch(() => { /* surfaced through call() */ })

  ws.on('error', (e) => { failure ??= new Error(`cannot reach crier daemon on port ${port}: ${e.message}`) })
  ws.on('close', () => {
    failure ??= new Error('connection to crier daemon closed')
    for (const [id, p] of pending) { clearTimeout(p.timer); p.reject(failure); pending.delete(id) }
  })
  ws.on('message', (data) => {
    let m: { id?: unknown; result?: unknown; error?: { message?: string } }
    try { m = JSON.parse(String(data)) } catch { return }
    const p = typeof m.id === 'number' ? pending.get(m.id) : undefined
    if (!p) return
    pending.delete(m.id as number)
    clearTimeout(p.timer)
    if (m.error) p.reject(new Error(m.error.message ?? 'crier daemon error'))
    else p.resolve(m.result)
  })

  return {
    async call(method, params) {
      await opened
      if (failure) throw failure
      const id = ++nextId
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          // A daemon that stops answering is treated as broken, so callers reconnect.
          failure ??= new Error(`crier daemon did not answer ${method} within ${timeoutMs} ms`)
          reject(failure)
          ws.terminate()
        }, timeoutMs)
        pending.set(id, { resolve, reject, timer })
        ws.send(JSON.stringify({ id, method, params: params ?? {} }))
      })
    },
    close() { ws.terminate() },
    isClosed: () => failure !== null || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING,
  }
}
