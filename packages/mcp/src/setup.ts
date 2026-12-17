// `crier-mcp setup` / `uninstall`: install this single-file CLI to ~/.crier/app, register it with the AI clients
// found on this machine, start the daemon at login on macOS, and check that everything is ready.
import fs from 'node:fs'
import path from 'node:path'

export const LAUNCH_LABEL = 'dev.crier.daemon'
const SECTION = 'mcp_servers.crier'

export interface Launch { node: string; cli: string }

// ---------- pure helpers ----------

const tomlString = (s: string) => JSON.stringify(s)

/** Replace (or append) the `[mcp_servers.crier]` table in a Codex config, leaving everything else as written. */
export function upsertCodexSection(text: string, l: Launch): string {
  const block = `[${SECTION}]\ncommand = ${tomlString(l.node)}\nargs = [${tomlString(l.cli)}]\n`
  const removed = removeCodexSection(text)
  const base = removed.replace(/\s*$/, '')
  return base ? `${base}\n\n${block}` : block
}

/** Drop the `[mcp_servers.crier]` table (header up to the next table header). */
export function removeCodexSection(text: string): string {
  const lines = text.split('\n')
  const out: string[] = []
  let skipping = false
  for (const line of lines) {
    const header = /^\s*\[([^\]]+)\]\s*(#.*)?$/.exec(line)
    if (header) skipping = header[1].trim() === SECTION
    if (!skipping) out.push(line)
  }
  return out.join('\n')
}

/** Set (or with `l === null`, remove) `mcpServers.crier` in a Cursor mcp.json; throws on invalid JSON. */
export function editCursorConfig(text: string, l: Launch | null): string {
  const cfg = text.trim() ? JSON.parse(text) as Record<string, unknown> : {}
  if (typeof cfg !== 'object' || cfg === null || Array.isArray(cfg)) throw new Error('not a JSON object')
  const servers = (typeof cfg.mcpServers === 'object' && cfg.mcpServers !== null ? cfg.mcpServers : {}) as Record<string, unknown>
  if (l) servers.crier = { command: l.node, args: [l.cli] }
  else delete servers.crier
  cfg.mcpServers = servers
  return JSON.stringify(cfg, null, 2) + '\n'
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** macOS LaunchAgent: start the daemon at login, restart it only if it crashed. */
export function launchAgentPlist(l: Launch, log: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LAUNCH_LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${xml(l.node)}</string><string>${xml(l.cli)}</string><string>daemon</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`
}

export function nodeTooOld(version: string): boolean {
  return Number(/^v?(\d+)/.exec(version)?.[1] ?? 0) < 20
}

// ---------- flow ----------

export interface SetupEnv {
  /** The user's home folder. */
  home: string
  /** Crier's data folder (~/.crier). */
  crierHome: string
  platform: NodeJS.Platform
  uid: number
  /** Absolute path of the node running this. */
  nodePath: string
  nodeVersion: string
  /** Absolute path of the running cli.js. */
  selfPath: string
  run(cmd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }>
  /** Absolute path of a command, or null when it is not installed. */
  which(name: string): string | null
  log(line: string): void
  stopDaemon(): Promise<void>
  /** Start the daemon if needed (non-macOS); resolves when it answers. */
  startDaemon(): Promise<void>
  /** Daemon status, or null if not running. */
  status(): Promise<{ protocolVersion: number; extensionConnected: boolean } | null>
  sleep(ms: number): Promise<void>
}

const ok = (s: string) => `  ✓ ${s}`
const no = (s: string) => `  ✗ ${s}`
const skip = (s: string) => `  – ${s}`

async function readIfExists(file: string): Promise<string | null> {
  try { return await fs.promises.readFile(file, 'utf8') } catch { return null }
}

function plistPath(env: SetupEnv) { return path.join(env.home, 'Library', 'LaunchAgents', `${LAUNCH_LABEL}.plist`) }

async function installSelf(env: SetupEnv): Promise<Launch> {
  const dir = path.join(env.crierHome, 'app')
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 })
  const cli = path.join(dir, 'cli.js')
  if (path.resolve(env.selfPath) !== path.resolve(cli)) await fs.promises.copyFile(env.selfPath, cli)
  await fs.promises.chmod(cli, 0o755)
  // The copied bundle is an ES module; without this Node would load it as CommonJS.
  await fs.promises.writeFile(path.join(dir, 'package.json'), '{ "type": "module" }\n')
  return { node: env.nodePath, cli }
}

async function registerClients(env: SetupEnv, l: Launch | null): Promise<number> {
  let done = 0
  const claude = env.which('claude')
  if (claude) {
    await env.run(claude, ['mcp', 'remove', 'crier', '-s', 'user'])
    if (!l) { env.log(ok('Claude Code: removed')); done++ }
    else {
      const r = await env.run(claude, ['mcp', 'add', 'crier', '-s', 'user', '--', l.node, l.cli])
      env.log(r.code === 0 ? ok('Claude Code') : no(`Claude Code: ${(r.stderr || r.stdout).trim().slice(0, 200)}`))
      if (r.code === 0) done++
    }
  }
  const codex = path.join(env.home, '.codex', 'config.toml')
  const codexText = await readIfExists(codex)
  if (codexText !== null) {
    await fs.promises.writeFile(codex, l ? upsertCodexSection(codexText, l) : removeCodexSection(codexText))
    env.log(ok(l ? 'Codex' : 'Codex: removed')); done++
  }
  const cursor = path.join(env.home, '.cursor', 'mcp.json')
  const cursorText = await readIfExists(cursor)
  if (cursorText !== null) {
    try {
      await fs.promises.writeFile(cursor, editCursorConfig(cursorText, l))
      env.log(ok(l ? 'Cursor' : 'Cursor: removed')); done++
    } catch (e) {
      env.log(no(`Cursor: ${cursor} is not valid JSON (${(e as Error).message}); left unchanged`))
    }
  }
  return done
}

async function launchAgent(env: SetupEnv, l: Launch | null) {
  if (env.platform !== 'darwin') {
    if (l) env.log(skip('Start at login: macOS only. Crier starts whenever your AI client starts.'))
    return
  }
  const file = plistPath(env)
  await env.run('launchctl', ['bootout', `gui/${env.uid}/${LAUNCH_LABEL}`])
  if (!l) {
    await fs.promises.rm(file, { force: true })
    env.log(ok('Start at login: removed'))
    return
  }
  await fs.promises.mkdir(path.dirname(file), { recursive: true })
  await fs.promises.writeFile(file, launchAgentPlist(l, path.join(env.crierHome, 'daemon.log')))
  const r = await env.run('launchctl', ['bootstrap', `gui/${env.uid}`, file])
  env.log(r.code === 0 ? ok('Start at login') : no(`Start at login: ${(r.stderr || r.stdout).trim().slice(0, 200)}`))
}

export async function setup(env: SetupEnv, opts: { waitForExtensionMs?: number } = {}): Promise<boolean> {
  if (nodeTooOld(env.nodeVersion)) {
    env.log(`Crier needs Node 20 or newer (this is ${env.nodeVersion}). Get it from https://nodejs.org`)
    return false
  }
  env.log('Setting up Crier')
  const l = await installSelf(env)
  env.log(ok(`Installed to ${l.cli}`))
  // An older daemon (another copy or version) would keep the port; the new one takes over below.
  await env.stopDaemon()
  const clients = await registerClients(env, l)
  if (clients === 0) {
    env.log(skip('No AI client found. Add this MCP server to yours:'))
    env.log(`      command: ${l.node}\n      args: ${l.cli}`)
  }
  await launchAgent(env, l)
  if (env.platform !== 'darwin') await env.startDaemon()

  env.log('\nChecking')
  let s = null as Awaited<ReturnType<SetupEnv['status']>>
  for (let i = 0; i < 20 && !s; i++) { s = await env.status(); if (!s) await env.sleep(250) }
  env.log(s ? ok('Crier is running') : no(`Crier is not running; see ${path.join(env.crierHome, 'daemon.log')}`))
  env.log(env.which('claude')
    ? ok('Right-click replies will use claude')
    : skip('Right-click replies need the claude command, or set CRIER_REPLY_CMD to your AI\'s command'))
  if (!s) return false
  if (!s.extensionConnected) {
    const wait = opts.waitForExtensionMs ?? 60_000
    env.log('  … Waiting for the Crier extension: open Chrome with Crier installed')
    for (let waited = 0; waited < wait && !s?.extensionConnected; waited += 1000) {
      await env.sleep(1000)
      s = await env.status()
    }
  }
  env.log(s?.extensionConnected
    ? ok('Crier extension connected')
    : no('Crier extension did not connect yet. Install it in Chrome; it connects by itself within 30 seconds.'))
  env.log(s?.extensionConnected ? '\nAll set.' : '\nAlmost there: install the extension and it connects by itself.')
  return true
}

export async function uninstall(env: SetupEnv): Promise<void> {
  env.log('Removing Crier')
  await env.stopDaemon()
  await launchAgent(env, null)
  await registerClients(env, null)
  await fs.promises.rm(path.join(env.crierHome, 'app'), { recursive: true, force: true })
  env.log(ok('Removed the installed app'))
  env.log(`\nYour task history is kept in ${env.crierHome}; delete that folder to remove it too.`)
}
