import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn as spawnChild } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PROTOCOL_VERSION } from '@crier/protocol'
import { createAgentClient, type AgentClient } from './agentClient.ts'

export interface DaemonInfo { port: number; localToken: string }
interface Found extends DaemonInfo { protocolVersion: unknown; status: Record<string, unknown> }

const PROBE_TIMEOUT_MS = 2000
const SPAWN_READY_MS = 5000
const OLD_EXIT_MS = 3000
// Must exceed the lock holder's worst case (probe + old-daemon shutdown + spawn wait, ~15 s).
const LOCK_STALE_MS = 30_000
// Must exceed LOCK_STALE_MS so a waiter can take over from a holder that died.
const OVERALL_MS = 45_000
const POLL_MS = 100

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The running daemon described by `<home>/daemon.json`, if it answers `status`; otherwise null. */
export async function findDaemon(home: string): Promise<Found | null> {
  let info: { port?: unknown; localToken?: unknown }
  try { info = JSON.parse(await fs.promises.readFile(path.join(home, 'daemon.json'), 'utf8')) } catch { return null }
  if (typeof info.port !== 'number' || typeof info.localToken !== 'string') return null
  const client = createAgentClient(info.port, info.localToken, PROBE_TIMEOUT_MS)
  try {
    const status = await Promise.race([
      client.call('status') as Promise<Record<string, unknown>>,
      sleep(PROBE_TIMEOUT_MS).then(() => { throw new Error('probe timed out') }),
    ])
    return { port: info.port, localToken: info.localToken, protocolVersion: status?.protocolVersion, status }
  } catch {
    return null
  } finally {
    client.close()
  }
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port })
    s.once('connect', () => { s.destroy(); resolve(true) })
    s.once('error', () => resolve(false))
  })
}

/** Ask the running daemon (if any) to exit and wait until its port is free. */
export async function stopDaemon(home: string): Promise<boolean> {
  const d = await findDaemon(home)
  if (!d) return false
  await shutdownOld(d)
  return true
}

async function shutdownOld(d: DaemonInfo) {
  const client = createAgentClient(d.port, d.localToken, PROBE_TIMEOUT_MS)
  try { await client.call('shutdown') } catch { /* it may already be going away */ } finally { client.close() }
  const until = Date.now() + OLD_EXIT_MS
  while (Date.now() < until && await portOpen(d.port)) await sleep(POLL_MS)
}

/** Exclusive spawn lock; returns a release function, or null if another process holds a fresh lock. */
async function tryLock(home: string): Promise<(() => Promise<void>) | null> {
  const file = path.join(home, 'spawn.lock')
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fh = await fs.promises.open(file, 'wx', 0o600)
      await fh.writeFile(String(process.pid))
      await fh.close()
      return () => fs.promises.rm(file, { force: true })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      const stat = await fs.promises.stat(file).catch(() => null)
      if (stat && Date.now() - stat.mtimeMs < LOCK_STALE_MS) return null
      await fs.promises.rm(file, { force: true })
    }
  }
  return null
}

const daemonLog = (home: string) => path.join(home, 'daemon.log')
const CLI_PATH = fileURLToPath(new URL('./cli.js', import.meta.url))

/** Start `crier-mcp daemon` as a detached process that outlives this one. */
export async function spawnDetachedDaemon(home: string, cliPath: string = CLI_PATH): Promise<void> {
  const log = fs.openSync(daemonLog(home), 'a', 0o600)
  try {
    fs.fchmodSync(log, 0o600)
    const child = spawnChild(process.execPath, [cliPath, 'daemon'], {
      detached: true, stdio: ['ignore', log, log], env: { ...process.env, CRIER_HOME: home },
    })
    child.on('error', (e) => process.stderr.write(`crier: could not start daemon: ${e.message}\n`))
    child.unref()
  } finally {
    fs.closeSync(log)
  }
}

/**
 * Find the shared local daemon, or start one. A daemon speaking another protocol version is
 * asked to shut down and replaced. Concurrent callers coordinate through `<home>/spawn.lock`.
 */
export async function ensureDaemon(home: string, opts: { spawn?: (home: string) => Promise<void> } = {}): Promise<DaemonInfo> {
  const spawn = opts.spawn ?? spawnDetachedDaemon
  fs.mkdirSync(home, { recursive: true, mode: 0o700 })
  const deadline = Date.now() + OVERALL_MS
  for (;;) {
    const found = await findDaemon(home)
    if (found && found.protocolVersion === PROTOCOL_VERSION) return { port: found.port, localToken: found.localToken }

    const release = await tryLock(home)
    if (release) {
      try {
        const again = await findDaemon(home) // someone may have finished starting it meanwhile
        if (again && again.protocolVersion === PROTOCOL_VERSION) return { port: again.port, localToken: again.localToken }
        if (again) await shutdownOld(again)
        await spawn(home)
        const until = Date.now() + SPAWN_READY_MS
        while (Date.now() < until) {
          const d = await findDaemon(home)
          if (d && d.protocolVersion === PROTOCOL_VERSION) return { port: d.port, localToken: d.localToken }
          await sleep(POLL_MS)
        }
        throw new Error(`crier daemon did not start within ${SPAWN_READY_MS / 1000} s (see ${daemonLog(home)})`)
      } finally {
        await release()
      }
    }
    if (Date.now() > deadline) throw new Error('timed out waiting for another process to start the crier daemon')
    await sleep(POLL_MS)
  }
}

/**
 * A long-lived AgentClient for the stdio server: connects on first use, and after the connection
 * breaks (daemon restarted, call timed out) closes it and connects again on the next call,
 * starting the daemon if needed. Concurrent callers share one connection attempt.
 */
export function daemonConnection(
  home: string,
  opts: { ensure?: (home: string) => Promise<DaemonInfo>; timeoutMs?: number } = {},
): AgentClient {
  const ensure = opts.ensure ?? ((h: string) => ensureDaemon(h))
  let client: AgentClient | null = null
  let connecting: Promise<AgentClient> | null = null
  const get = (): Promise<AgentClient> => {
    if (client && !client.isClosed()) return Promise.resolve(client)
    connecting ??= (async () => {
      try {
        client?.close()
        client = null
        const { port, localToken } = await ensure(home)
        client = createAgentClient(port, localToken, opts.timeoutMs)
        return client
      } finally {
        connecting = null
      }
    })()
    return connecting
  }
  return {
    async call(method, params) {
      let c: AgentClient
      try { c = await get() } catch (e) { throw new Error(`crier daemon is not available: ${(e as Error).message}`) }
      return c.call(method, params)
    },
    close: () => client?.close(),
    isClosed: () => false,
  }
}
