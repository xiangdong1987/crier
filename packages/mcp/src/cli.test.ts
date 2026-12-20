import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createAgentClient } from './agentClient.ts'

const pkgDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const cli = path.join(pkgDir, 'dist', 'cli.js')
let home: string
let env: NodeJS.ProcessEnv

beforeAll(() => { execFileSync(process.execPath, ['build.mjs'], { cwd: pkgDir, stdio: 'pipe' }) }, 60_000)

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-cli-'))
  env = { ...process.env, CRIER_HOME: home, CRIER_PORT: String(20000 + Math.floor(Math.random() * 30000)) }
})

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

/** Shut down whatever daemon the CLI left behind in this home, and wait for it to exit. */
afterEach(async () => {
  const file = path.join(home, 'daemon.json')
  if (fs.existsSync(file)) {
    const { port, pid, localToken } = JSON.parse(fs.readFileSync(file, 'utf8'))
    const c = createAgentClient(port, localToken)
    try { await c.call('shutdown') } catch { /* fall through to kill */ } finally { c.close() }
    for (let i = 0; i < 50 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100))
    if (alive(pid)) process.kill(pid, 'SIGKILL')
    expect(alive(pid)).toBe(false)
  }
  fs.rmSync(home, { recursive: true, force: true })
})

const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8', timeout: 20_000 })

describe('crier-mcp CLI', () => {
  it('builds an executable dist/cli.js', () => {
    expect(fs.readFileSync(cli, 'utf8').startsWith('#!/usr/bin/env node')).toBe(true)
    expect(fs.statSync(cli).mode & 0o111).not.toBe(0)
  })

  it('pair starts the daemon and prints a 6-digit code', () => {
    const r = run('pair')
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/Pairing code: \d{6} \(expires in 10 minutes\)/)
    expect(fs.existsSync(path.join(home, 'daemon.json'))).toBe(true)
    const log = path.join(home, 'daemon.log')
    expect(fs.statSync(log).mode & 0o777).toBe(0o600)
    expect(fs.readFileSync(log, 'utf8')).toMatch(/daemon listening on 127\.0\.0\.1:\d+/)
  }, 30_000)

  it('daemon rejects an invalid CRIER_PORT', () => {
    env.CRIER_PORT = '80'
    const r = run('daemon')
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/CRIER_PORT must be an integer from 1024 to 65525/)
  })

  it('status reports a running daemon', () => {
    expect(run('status').stdout).toMatch(/not running/i)
    run('pair')
    const r = run('status')
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/running on 127\.0\.0\.1:\d+/)
    expect(r.stdout).toMatch(/not paired/i)
  }, 30_000)

  it('vault sets, shows and turns off the notes folder', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-vault-'))
    try {
      expect(run('vault').stdout).toMatch(/no notes folder/i)
      const r = run('vault', dir)
      expect(r.status).toBe(0)
      expect(JSON.parse(fs.readFileSync(path.join(home, 'vault.json'), 'utf8')).dir).toBe(dir)
      expect(run('vault').stdout).toContain(dir)
      expect(run('vault', path.join(dir, 'missing')).status).toBe(1)
      expect(run('vault', '--off').status).toBe(0)
      expect(fs.existsSync(path.join(home, 'vault.json'))).toBe(false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('unknown command prints usage and exits 2', () => {
    const r = run('bogus')
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/Usage/)
    expect(r.stdout).toBe('')
  })

  it('serves MCP over stdio with nothing else on stdout', async () => {
    const transport = new StdioClientTransport({ command: process.execPath, args: [cli], env: env as Record<string, string>, stderr: 'pipe' })
    const client = new Client({ name: 'stdio-test', version: '1.0.0' })
    await client.connect(transport)
    try {
      const r = await client.callTool({ name: 'crier_status', arguments: {} }) as { content: { text: string }[]; isError?: boolean }
      expect(r.isError).toBeFalsy()
      expect(JSON.parse(r.content[0].text)).toMatchObject({ extensionConnected: false })
    } finally {
      await client.close()
    }
  }, 30_000)
})
