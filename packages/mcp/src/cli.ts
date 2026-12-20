#!/usr/bin/env node
// stdout belongs to the MCP protocol in stdio mode: log only to stderr.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import pkg from '../package.json' with { type: 'json' }
import { crierHome } from './paths.ts'
import { startDaemon } from './daemon.ts'
import os from 'node:os'
import path from 'node:path'
import { spawn as spawnChild } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { daemonConnection, ensureDaemon, findDaemon, spawnDetachedDaemon, stopDaemon } from './launcher.ts'
import { resolveCommand } from './reply.ts'
import { setup, uninstall, type SetupEnv } from './setup.ts'
import { createAgentClient, type AgentClient } from './agentClient.ts'
import { registerTools } from './tools.ts'
import { readVault, setVault } from './vault.ts'

const USAGE = `Usage: crier-mcp [command]

  (no command)  Run the MCP server on stdio (configure this in your AI client)
  daemon        Run the background daemon in the foreground
  pair          Print a pairing code for the Crier extension
  unpair        Forget the paired extension
  status        Show daemon and extension status
  setup         Install Crier for this user: register it with your AI clients and start it at login (macOS)
  uninstall     Undo setup (your task history is kept)
  vault [dir]   Show, or set, the notes folder the AI reads (voice.md, facts.md, patterns.md) and fills (posted/, analyses/)
  vault --off   Stop using a notes folder
`

function vault(arg: string | undefined) {
  const home = crierHome()
  if (arg === '--off') { setVault(home, null); process.stdout.write('Notes folder turned off.\n'); return }
  if (arg !== undefined) setVault(home, arg)
  const v = readVault(home)
  process.stdout.write(v
    ? `Notes folder: ${v.dir}\n  voice: ${v.voice}\n  facts: ${v.facts}\n  posted notes: ${v.posted}/\n  post analyses: ${v.analyses}/\n  posting patterns: ${v.patterns}\n(edit ${path.join(home, 'vault.json')} to rename these)\n`
    : 'No notes folder. Set one with: crier-mcp vault <folder>\n')
}

async function serveStdio() {
  const home = crierHome()
  const conn = daemonConnection(home)
  // Start (or find) the daemon up front; if that fails the tools report it on each call.
  conn.call('status').catch((e) => process.stderr.write(`crier: ${(e as Error).message}\n`))
  const server = new McpServer({ name: 'crier', version: pkg.version })
  registerTools(server, conn, () => server.server.getClientVersion()?.name ?? 'AI')
  const transport = new StdioServerTransport()
  transport.onclose = () => { conn.close(); process.exit(0) }
  process.stdin.on('end', () => { conn.close(); process.exit(0) })
  await server.connect(transport)
}

async function runDaemon() {
  // CRIER_PORT overrides the default base port; meant for tests and development only.
  let basePort: number | undefined
  if (process.env.CRIER_PORT !== undefined) {
    basePort = Number(process.env.CRIER_PORT)
    if (!Number.isInteger(basePort) || basePort < 1024 || basePort > 65525) {
      process.stderr.write(`crier: CRIER_PORT must be an integer from 1024 to 65525, got ${JSON.stringify(process.env.CRIER_PORT)}\n`)
      process.exit(2)
    }
  }
  const d = await startDaemon({ home: crierHome(), basePort })
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { void d.close() })
  process.stderr.write(`crier: daemon listening on 127.0.0.1:${d.port}\n`)
  await d.closed
  process.exit(0)
}

async function withDaemon<T>(fn: (c: AgentClient) => Promise<T>): Promise<T> {
  const { port, localToken } = await ensureDaemon(crierHome())
  const c = createAgentClient(port, localToken)
  try { return await fn(c) } finally { c.close() }
}

async function pair() {
  const { code, expiresAt } = await withDaemon((c) => c.call('pairCode')) as { code: string; expiresAt: string }
  const minutes = Math.round((Date.parse(expiresAt) - Date.now()) / 60_000)
  process.stdout.write(`Pairing code: ${code} (expires in ${minutes} minutes)\n` +
    'Open the Crier side panel in Chrome, choose Pair, and enter this code. The code works once.\n')
}

async function unpair() {
  await withDaemon((c) => c.call('unpair'))
  process.stdout.write('Extension unpaired. Run `crier-mcp pair` to pair again.\n')
}

async function status() {
  const d = await findDaemon(crierHome())
  if (!d) {
    process.stdout.write('Crier daemon: not running (it starts when your AI client launches crier-mcp, or run `crier-mcp pair`)\n')
    return
  }
  const s = d.status as { extensionConnected: boolean; paired: boolean; pending: number; protocolVersion: number }
  const ext = !s.paired ? 'not paired (run `crier-mcp pair`)' : s.extensionConnected ? 'paired, connected' : 'paired, not connected'
  process.stdout.write(`Crier daemon: running on 127.0.0.1:${d.port} (protocol ${s.protocolVersion})\n` +
    `Extension: ${ext}\nPending tasks: ${s.pending}\n`)
}

function setupEnv(): SetupEnv {
  const home = crierHome()
  return {
    home: os.homedir(), crierHome: home, platform: process.platform, uid: process.getuid?.() ?? 0,
    nodePath: process.execPath, nodeVersion: process.version, selfPath: fileURLToPath(import.meta.url),
    run: (cmd, args) => new Promise((resolve) => {
      const child = spawnChild(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (d) => { stdout += d })
      child.stderr.on('data', (d) => { stderr += d })
      child.on('error', (e) => resolve({ code: 127, stdout, stderr: e.message }))
      child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }))
    }),
    which: (name) => { const p = resolveCommand(name, process.env); return path.isAbsolute(p) ? p : null },
    log: (line) => process.stdout.write(line + '\n'),
    stopDaemon: async () => { await stopDaemon(home) },
    startDaemon: () => spawnDetachedDaemon(home, path.join(home, 'app', 'cli.js')),
    status: async () => {
      const d = await findDaemon(home)
      return d ? d.status as { protocolVersion: number; extensionConnected: boolean } : null
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  }
}

async function main(cmd: string | undefined) {
  switch (cmd) {
    case undefined: return serveStdio()
    case 'daemon': return runDaemon()
    case 'pair': await pair(); break
    case 'unpair': await unpair(); break
    case 'status': await status(); break
    case 'setup': if (!(await setup(setupEnv()))) process.exit(1); break
    case 'uninstall': await uninstall(setupEnv()); break
    case 'vault': vault(process.argv[3]); break
    case 'help': case '--help': case '-h': process.stdout.write(USAGE); break
    default:
      process.stderr.write(`Unknown command: ${cmd}\n\n${USAGE}`)
      process.exit(2)
  }
  process.exit(0)
}

main(process.argv[2]).catch((e) => {
  process.stderr.write(`crier: ${(e as Error).message}\n`)
  process.exit(1)
})
