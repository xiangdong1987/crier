#!/usr/bin/env node
// stdout belongs to the MCP protocol in stdio mode: log only to stderr.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import pkg from '../package.json' with { type: 'json' }
import { crierHome } from './paths.ts'
import { startDaemon } from './daemon.ts'
import { ensureDaemon, findDaemon } from './launcher.ts'
import { createAgentClient, type AgentClient } from './agentClient.ts'
import { registerTools } from './tools.ts'

const USAGE = `Usage: crier-mcp [command]

  (no command)  Run the MCP server on stdio (configure this in your AI client)
  daemon        Run the background daemon in the foreground
  pair          Print a pairing code for the Crier extension
  unpair        Forget the paired extension
  status        Show daemon and extension status
`

/** Connects on first use and reconnects (starting the daemon if needed) after the connection drops. */
function daemonConnection(home: string): AgentClient {
  let client: AgentClient | null = null
  const get = async () => {
    if (client && !client.isClosed()) return client
    client?.close()
    const { port, localToken } = await ensureDaemon(home)
    client = createAgentClient(port, localToken)
    return client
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
  const basePort = process.env.CRIER_PORT ? Number(process.env.CRIER_PORT) : undefined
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

async function main(cmd: string | undefined) {
  switch (cmd) {
    case undefined: return serveStdio()
    case 'daemon': return runDaemon()
    case 'pair': await pair(); break
    case 'unpair': await unpair(); break
    case 'status': await status(); break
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
