import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocketServer } from 'ws'
import { PROTOCOL_VERSION } from '@crier/protocol'
import { startDaemon, type DaemonHandle } from './daemon.ts'
import { daemonConnection, ensureDaemon, findDaemon } from './launcher.ts'
import { createAgentClient } from './agentClient.ts'

let home: string
const daemons: DaemonHandle[] = []
const fakes: WebSocketServer[] = []
const basePort = () => 20000 + Math.floor(Math.random() * 30000)

beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-launch-')) })
afterEach(async () => {
  for (const d of daemons.splice(0)) await d.close()
  for (const f of fakes.splice(0)) await new Promise((r) => f.close(r))
  fs.rmSync(home, { recursive: true, force: true })
})

/** A spawn stand-in that starts an in-process daemon, like `crier-mcp daemon` would. */
function inProcessSpawn(delayMs = 0) {
  const calls: string[] = []
  const spawn = async (h: string) => {
    calls.push(h)
    setTimeout(() => { void startDaemon({ home: h, basePort: basePort() }).then((d) => daemons.push(d)) }, delayMs)
  }
  return { spawn, calls }
}

const writeDaemonJson = (data: object) => fs.writeFileSync(path.join(home, 'daemon.json'), JSON.stringify(data))

describe('ensureDaemon', () => {
  it('spawns when there is no daemon.json', async () => {
    const { spawn, calls } = inProcessSpawn()
    const r = await ensureDaemon(home, { spawn })
    expect(calls).toEqual([home])
    expect(r.port).toBe(daemons[0].port)
    expect(r.localToken).toBe(daemons[0].localToken)
  })

  it('spawns again when daemon.json points at a dead daemon', async () => {
    writeDaemonJson({ port: basePort(), pid: 999999, protocolVersion: PROTOCOL_VERSION, localToken: 'stale' })
    const { spawn, calls } = inProcessSpawn()
    const r = await ensureDaemon(home, { spawn })
    expect(calls).toHaveLength(1)
    expect(r.localToken).toBe(daemons[0].localToken)
  })

  it('reuses a live daemon with the same protocol version', async () => {
    const d = await startDaemon({ home, basePort: basePort() })
    daemons.push(d)
    const { spawn, calls } = inProcessSpawn()
    const r = await ensureDaemon(home, { spawn })
    expect(calls).toHaveLength(0)
    expect(r).toEqual({ port: d.port, localToken: d.localToken })
  })

  it('asks an old-version daemon to shut down, then spawns', async () => {
    const port = basePort()
    const seen: string[] = []
    const fake = new WebSocketServer({ host: '127.0.0.1', port })
    fakes.push(fake)
    await new Promise((r) => fake.once('listening', r))
    fake.on('connection', (ws) => ws.on('message', (data) => {
      const req = JSON.parse(String(data))
      seen.push(req.method)
      if (req.method === 'status') {
        ws.send(JSON.stringify({ id: req.id, result: { extensionConnected: false, paired: false, pending: 0, protocolVersion: PROTOCOL_VERSION + 99 } }))
      } else if (req.method === 'shutdown') {
        ws.send(JSON.stringify({ id: req.id, result: { ok: true } }))
        for (const c of fake.clients) c.terminate()
        fake.close()
      }
    }))
    writeDaemonJson({ port, pid: 999999, protocolVersion: PROTOCOL_VERSION + 99, localToken: 'old' })

    const { spawn, calls } = inProcessSpawn()
    const r = await ensureDaemon(home, { spawn })
    expect(seen[0]).toBe('status')
    expect(seen.at(-1)).toBe('shutdown')
    expect(calls).toHaveLength(1)
    expect(r.localToken).toBe(daemons[0].localToken)
  })

  it('spawns only once when two callers race', async () => {
    const { spawn, calls } = inProcessSpawn(150)
    const [a, b] = await Promise.all([ensureDaemon(home, { spawn }), ensureDaemon(home, { spawn })])
    expect(calls).toHaveLength(1)
    expect(a).toEqual(b)
    expect(fs.existsSync(path.join(home, 'spawn.lock'))).toBe(false)
  })

  it('findDaemon reports null when nothing is running', async () => {
    expect(await findDaemon(home)).toBeNull()
  })
})

describe('createAgentClient', () => {
  it('calls methods and surfaces daemon errors', async () => {
    const d = await startDaemon({ home, basePort: basePort() })
    daemons.push(d)
    const c = createAgentClient(d.port, d.localToken)
    try {
      expect(await c.call('status')).toMatchObject({ protocolVersion: PROTOCOL_VERSION, extensionConnected: false })
      await expect(c.call('cancel', { id: 'nope' })).rejects.toThrow(/unknown task nope/)
    } finally {
      c.close()
    }
  })

  it('rejects calls when the token is wrong', async () => {
    const d = await startDaemon({ home, basePort: basePort() })
    daemons.push(d)
    const c = createAgentClient(d.port, 'wrong')
    await expect(c.call('status')).rejects.toThrow()
    expect(c.isClosed()).toBe(true)
    c.close()
  })
})

describe('daemonConnection', () => {
  const conns: { close(): void }[] = []
  afterEach(() => { for (const c of conns.splice(0)) c.close() })

  function counted(ensure: (h: string) => Promise<{ port: number; localToken: string }>) {
    const calls: string[] = []
    return { calls, ensure: (h: string) => { calls.push(h); return ensure(h) } }
  }

  it('shares one connection attempt between concurrent first calls', async () => {
    const { spawn, calls: spawns } = inProcessSpawn(150)
    const { ensure, calls } = counted((h) => ensureDaemon(h, { spawn }))
    const conn = daemonConnection(home, { ensure })
    conns.push(conn)
    const [a, b] = await Promise.all([conn.call('status'), conn.call('status')])
    expect(a).toMatchObject({ protocolVersion: PROTOCOL_VERSION })
    expect(b).toEqual(a)
    expect(calls).toHaveLength(1)
    expect(spawns).toHaveLength(1)
  })

  it('respawns and reconnects after the daemon shuts down', async () => {
    const { spawn, calls: spawns } = inProcessSpawn()
    const conn = daemonConnection(home, { ensure: (h) => ensureDaemon(h, { spawn }) })
    conns.push(conn)
    await conn.call('status')
    await conn.call('shutdown')
    await daemons[0].closed
    await new Promise((r) => setTimeout(r, 50)) // let the client see the socket close
    expect(await conn.call('status')).toMatchObject({ protocolVersion: PROTOCOL_VERSION })
    expect(spawns).toHaveLength(2)
  })

  it('treats a daemon that never answers as broken and reconnects on the next call', async () => {
    const port = basePort()
    const silent = new WebSocketServer({ host: '127.0.0.1', port })
    fakes.push(silent)
    await new Promise((r) => silent.once('listening', r))
    const real = await startDaemon({ home, basePort: basePort() })
    daemons.push(real)
    const targets = [{ port, localToken: 'x' }, { port: real.port, localToken: real.localToken }]
    const { ensure, calls } = counted(async () => targets[Math.min(calls.length - 1, 1)])
    const conn = daemonConnection(home, { ensure, timeoutMs: 200 })
    conns.push(conn)
    await expect(conn.call('status')).rejects.toThrow(/did not answer status/)
    expect(await conn.call('status')).toMatchObject({ protocolVersion: PROTOCOL_VERSION })
    expect(calls).toHaveLength(2)
  })

  it('reports a clear error when the daemon cannot be started', async () => {
    const conn = daemonConnection(home, { ensure: async () => { throw new Error('boom') } })
    conns.push(conn)
    await expect(conn.call('status')).rejects.toThrow(/crier daemon is not available: boom/)
  })
})
