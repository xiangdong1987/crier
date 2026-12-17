// End-to-end smoke test: real crier-mcp (stdio) + real daemon + a fake extension speaking the /ext protocol.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import WebSocket from 'ws'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cli = path.join(root, 'packages/mcp/dist/cli.js')
const EXT_ID = 'hffkcogcdjkdefihffnankihckimdpil'
const ORIGIN = `chrome-extension://${EXT_ID}`
const POSTED_URL = 'https://www.reddit.com/r/test/comments/abc123/x/'

function assert(cond, msg) { if (!cond) throw new Error(`assertion failed: ${msg}`) }

function openExt(port, origin) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ext`, { headers: { Origin: origin } })
  const queue = []
  const waiters = []
  ws.on('message', (d) => {
    const m = JSON.parse(String(d))
    if (m.type === 'ping') return
    const w = waiters.shift()
    if (w) w(m); else queue.push(m)
  })
  return {
    ws,
    opened: new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); ws.once('unexpected-response', (_q, r) => rej(new Error(`HTTP ${r.statusCode}`))) }),
    next: (ms = 5000) => new Promise((res, rej) => {
      if (queue.length) return res(queue.shift())
      const t = setTimeout(() => rej(new Error('timed out waiting for a message from the daemon')), ms)
      waiters.push((m) => { clearTimeout(t); res(m) })
    }),
    send: (m) => ws.send(JSON.stringify(m)),
  }
}

async function agentCall(port, token, method, params = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/agent`, { headers: { Authorization: `Bearer ${token}` } })
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej) })
  try {
    return await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error(`agent ${method} timed out`)), 5000)
      ws.once('message', (d) => {
        clearTimeout(t)
        const m = JSON.parse(String(d))
        m.error ? rej(new Error(m.error.message)) : res(m.result)
      })
      ws.send(JSON.stringify({ id: 1, method, params }))
    })
  } finally { ws.terminate() }
}

const toolJson = (r) => { assert(!r.isError, `tool error: ${JSON.stringify(r.content)}`); return JSON.parse(r.content[0].text) }

async function main() {
  // Always rebuild so the smoke test never runs a stale dist.
  console.log('smoke: building crier-mcp')
  const b = spawnSync('pnpm', ['--filter', 'crier-mcp', 'build'], { cwd: root, stdio: 'inherit' })
  if (b.status !== 0) throw new Error('crier-mcp build failed')
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-smoke-'))
  const port = 20000 + crypto.randomInt(0, 20000)
  const env = { ...process.env, CRIER_HOME: home, CRIER_PORT: String(port) }
  let client
  let daemon = null
  try {
    // Starting the stdio server also launches the detached daemon.
    client = new Client({ name: 'crier-smoke', version: '0.0.0' })
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli], env, stderr: 'ignore' }))
    const tools = (await client.listTools()).tools.map((t) => t.name).sort()
    assert(tools.join() === 'crier_cancel_task,crier_get_results,crier_list_tasks,crier_push_tasks,crier_render_cover,crier_status', `tool list: ${tools}`)

    const dj = path.join(home, 'daemon.json')
    for (let i = 0; i < 100 && !fs.existsSync(dj); i++) await new Promise((r) => setTimeout(r, 100))
    assert(fs.existsSync(dj), 'daemon.json was not written')
    daemon = JSON.parse(fs.readFileSync(dj, 'utf8'))

    const { code } = await agentCall(daemon.port, daemon.localToken, 'pairCode')
    assert(/^\d{6}$/.test(code), 'pairing code is 6 digits')

    // A web page origin must not reach /ext.
    const evil = openExt(daemon.port, 'https://evil.example')
    let rejected = false
    try { await evil.opened } catch { rejected = true }
    evil.ws.terminate()
    assert(rejected, 'WebSocket from a web origin must be rejected')

    // Pair, then reconnect with the key.
    const p = openExt(daemon.port, ORIGIN)
    await p.opened
    p.send({ type: 'pair', code, extensionId: EXT_ID })
    const paired = await p.next()
    assert(paired.type === 'paired' && typeof paired.key === 'string', `expected paired, got ${JSON.stringify(paired)}`)
    p.ws.terminate()

    const ext = openExt(daemon.port, ORIGIN)
    await ext.opened
    ext.send({ type: 'hello', key: paired.key })
    assert((await ext.next()).type === 'welcome', 'expected welcome')
    const first = await ext.next()
    assert(first.type === 'snapshot' && first.tasks.length === 0, 'expected an empty snapshot')

    // The AI pushes one task.
    const pushed = toolJson(await client.callTool({
      name: 'crier_push_tasks',
      arguments: { tasks: [{ channel: 'reddit', kind: 'original', title: 'Smoke test post', community: 'test', body: 'Hello from the smoke test.' }] },
    }))
    assert(pushed[0]?.ok === true, `push rejected: ${JSON.stringify(pushed)}`)
    const id = pushed[0].id

    const snap = await ext.next()
    assert(snap.type === 'snapshot' && snap.tasks.some((t) => t.id === id && t.status === 'pending'), 'extension did not get the task')

    ext.send({ type: 'open', id })
    let m
    do { m = await ext.next() } while (m.type !== 'ack')
    assert(m.id === id && m.status === 'opened', `expected ack opened, got ${JSON.stringify(m)}`)

    ext.send({ type: 'posted', id, url: POSTED_URL })
    do { m = await ext.next() } while (m.type !== 'ack')
    assert(m.status === 'posted', `expected ack posted, got ${JSON.stringify(m)}`)

    const results = toolJson(await client.callTool({ name: 'crier_get_results', arguments: {} }))
    const row = (Array.isArray(results) ? results : results.results ?? []).find((r) => r.id === id)
    assert(row && row.status === 'posted' && row.postedUrl === POSTED_URL, `results missing the posted URL: ${JSON.stringify(results)}`)
    ext.ws.terminate()
    console.log('smoke: ok')
  } finally {
    if (!daemon) {
      // The stdio server may still be launching the daemon; give it a moment to write daemon.json.
      for (let i = 0; i < 50 && !daemon; i++) {
        try { daemon = JSON.parse(fs.readFileSync(path.join(home, 'daemon.json'), 'utf8')) } catch { await new Promise((r) => setTimeout(r, 100)) }
      }
    }
    if (daemon) {
      try { await agentCall(daemon.port, daemon.localToken, 'shutdown') } catch { /* already gone */ }
    }
    try { await client?.close() } catch { /* ignore */ }
    if (daemon?.pid) {
      for (let i = 0; i < 30; i++) {
        try { process.kill(daemon.pid, 0) } catch { break }
        await new Promise((r) => setTimeout(r, 100))
      }
      try { process.kill(daemon.pid, 'SIGKILL') } catch { /* gone */ }
    }
    fs.rmSync(home, { recursive: true, force: true })
  }
}

main().then(() => process.exit(0), (e) => { console.error(`smoke: FAILED: ${e.message}`); process.exit(1) })
