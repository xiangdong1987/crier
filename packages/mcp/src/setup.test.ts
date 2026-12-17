import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  LAUNCH_LABEL, editCursorConfig, launchAgentPlist, nodeTooOld, removeCodexSection, setup, uninstall, upsertCodexSection,
  type SetupEnv,
} from './setup.ts'

const L = { node: '/opt/node/bin/node', cli: '/Users/me/.crier/app/cli.js' }

describe('codex config', () => {
  it('appends the crier table and keeps the rest as written', () => {
    const text = '# mine\nmodel = "o3"\n\n[mcp_servers.other]\ncommand = "x"\n'
    const out = upsertCodexSection(text, L)
    expect(out).toContain('# mine\nmodel = "o3"\n\n[mcp_servers.other]\ncommand = "x"')
    expect(out).toContain('[mcp_servers.crier]\ncommand = "/opt/node/bin/node"\nargs = ["/Users/me/.crier/app/cli.js"]\n')
  })

  it('replaces an existing crier table, including its old args, without touching the next table', () => {
    const text = '[mcp_servers.crier]\ncommand = "node"\nargs = ["/old/cli.js"]\n\n[mcp_servers.other]\ncommand = "x"\n'
    const out = upsertCodexSection(text, L)
    expect(out).not.toContain('/old/cli.js')
    expect(out.match(/\[mcp_servers\.crier\]/g)).toHaveLength(1)
    expect(out).toContain('[mcp_servers.other]\ncommand = "x"')
    expect(removeCodexSection(out)).not.toContain('crier')
  })

  it('writes a fresh file when there was nothing', () => {
    expect(upsertCodexSection('', L)).toBe('[mcp_servers.crier]\ncommand = "/opt/node/bin/node"\nargs = ["/Users/me/.crier/app/cli.js"]\n')
  })
})

describe('cursor config', () => {
  it('adds and removes mcpServers.crier, keeping other servers', () => {
    const added = JSON.parse(editCursorConfig('{"mcpServers":{"other":{"command":"x"}}}', L))
    expect(added.mcpServers).toEqual({ other: { command: 'x' }, crier: { command: L.node, args: [L.cli] } })
    expect(JSON.parse(editCursorConfig(JSON.stringify(added), null)).mcpServers).toEqual({ other: { command: 'x' } })
    expect(JSON.parse(editCursorConfig('', L)).mcpServers.crier.args).toEqual([L.cli])
  })

  it('refuses invalid JSON instead of overwriting it', () => {
    expect(() => editCursorConfig('{ not json', L)).toThrow()
    expect(() => editCursorConfig('[]', L)).toThrow()
  })
})

describe('launch agent and node version', () => {
  it('starts the daemon at login and restarts it only after a crash', () => {
    const p = launchAgentPlist({ node: '/a & b/node', cli: '/c/cli.js' }, '/l/daemon.log')
    expect(p).toContain(`<string>${LAUNCH_LABEL}</string>`)
    expect(p).toContain('<string>/a &amp; b/node</string><string>/c/cli.js</string><string>daemon</string>')
    expect(p).toContain('<key>SuccessfulExit</key><false/>')
  })

  it('needs Node 20', () => {
    expect(nodeTooOld('v18.20.0')).toBe(true)
    expect(nodeTooOld('v20.0.0')).toBe(false)
    expect(nodeTooOld('v22.1.0')).toBe(false)
  })
})

describe('setup and uninstall', () => {
  let root: string
  let calls: string[][]
  let logs: string[]
  let connected: boolean

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-setup-'))
    fs.writeFileSync(path.join(root, 'bundle.js'), '// cli')
    calls = []
    logs = []
    connected = true
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  function env(over: Partial<SetupEnv> = {}): SetupEnv {
    return {
      home: path.join(root, 'home'), crierHome: path.join(root, 'home', '.crier'), platform: 'darwin', uid: 501,
      nodePath: '/opt/node/bin/node', nodeVersion: 'v20.18.1', selfPath: path.join(root, 'bundle.js'),
      run: async (cmd, args) => { calls.push([cmd, ...args]); return { code: 0, stdout: '', stderr: '' } },
      which: (n) => (n === 'claude' ? '/bin/claude' : null),
      log: (l) => logs.push(l),
      stopDaemon: async () => { calls.push(['stop']) },
      startDaemon: async () => { calls.push(['start']) },
      status: async () => ({ protocolVersion: 3, extensionConnected: connected }),
      sleep: async () => {},
      ...over,
    }
  }
  const home = (...p: string[]) => path.join(root, 'home', ...p)

  it('installs itself, registers every client found, starts at login, and reports ready', async () => {
    fs.mkdirSync(home('.codex'), { recursive: true })
    fs.writeFileSync(home('.codex', 'config.toml'), 'model = "o3"\n')
    fs.mkdirSync(home('.cursor'), { recursive: true })
    fs.writeFileSync(home('.cursor', 'mcp.json'), '{}')

    expect(await setup(env())).toBe(true)

    const cli = home('.crier', 'app', 'cli.js')
    expect(fs.readFileSync(cli, 'utf8')).toBe('// cli')
    expect(JSON.parse(fs.readFileSync(home('.crier', 'app', 'package.json'), 'utf8'))).toEqual({ type: 'module' })
    expect(calls).toContainEqual(['/bin/claude', 'mcp', 'add', 'crier', '-s', 'user', '--', '/opt/node/bin/node', cli])
    expect(fs.readFileSync(home('.codex', 'config.toml'), 'utf8')).toContain(`args = [${JSON.stringify(cli)}]`)
    expect(JSON.parse(fs.readFileSync(home('.cursor', 'mcp.json'), 'utf8')).mcpServers.crier.args).toEqual([cli])
    const plist = home('Library', 'LaunchAgents', `${LAUNCH_LABEL}.plist`)
    expect(fs.readFileSync(plist, 'utf8')).toContain(cli)
    expect(calls).toContainEqual(['launchctl', 'bootstrap', 'gui/501', plist])
    expect(calls.findIndex((c) => c[0] === 'stop')).toBeLessThan(calls.findIndex((c) => c[1] === 'bootstrap'))
    expect(logs.join('\n')).toContain('All set.')
  })

  it('without any AI client it says how to add it by hand; off macOS it starts the daemon instead', async () => {
    await setup(env({ which: () => null, platform: 'linux' }))
    const out = logs.join('\n')
    expect(out).toContain('No AI client found')
    expect(out).toContain('macOS only')
    expect(calls).toContainEqual(['start'])
    expect(calls.some((c) => c[0] === 'launchctl')).toBe(false)
  })

  it('stops on old Node, and waits then explains when the extension does not connect', async () => {
    expect(await setup(env({ nodeVersion: 'v18.0.0' }))).toBe(false)
    expect(logs.join('\n')).toContain('Node 20')

    logs = []
    connected = false
    await setup(env(), { waitForExtensionMs: 3000 })
    expect(logs.join('\n')).toContain('did not connect yet')
  })

  it('uninstall removes the app, login item and client entries but keeps tasks', async () => {
    fs.mkdirSync(home('.cursor'), { recursive: true })
    fs.writeFileSync(home('.cursor', 'mcp.json'), '{}')
    await setup(env())
    fs.writeFileSync(home('.crier', 'tasks.json'), '[]')
    calls = []
    await uninstall(env())
    expect(fs.existsSync(home('.crier', 'app'))).toBe(false)
    expect(fs.existsSync(home('Library', 'LaunchAgents', `${LAUNCH_LABEL}.plist`))).toBe(false)
    expect(JSON.parse(fs.readFileSync(home('.cursor', 'mcp.json'), 'utf8')).mcpServers.crier).toBeUndefined()
    expect(calls).toContainEqual(['/bin/claude', 'mcp', 'remove', 'crier', '-s', 'user'])
    expect(fs.existsSync(home('.crier', 'tasks.json'))).toBe(true)
  })
})
