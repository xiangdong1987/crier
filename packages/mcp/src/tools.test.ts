import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { startDaemon, type DaemonHandle } from './daemon.ts'
import { createAgentClient, type AgentClient } from './agentClient.ts'
import { registerTools } from './tools.ts'

let home: string
let daemon: DaemonHandle
let agentClient: AgentClient
let server: McpServer
let client: Client
let rendered: unknown[] = []

beforeEach(async () => {
  rendered = []
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'crier-tools-'))
  daemon = await startDaemon({ home, basePort: 20000 + Math.floor(Math.random() * 30000) })
  agentClient = createAgentClient(daemon.port, daemon.localToken)
  server = new McpServer({ name: 'crier', version: '0.0.0' })
  registerTools(server, agentClient, () => server.server.getClientVersion()?.name ?? 'AI', async (input) => {
    rendered.push(input)
    if ((input as { title?: string }).title === 'boom') throw new Error('cover failed')
    return { path: '/covers/x.png', width: 1080, height: 1440 }
  })
  client = new Client({ name: 'test-ai', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
})
afterEach(async () => {
  await client.close()
  await server.close()
  agentClient.close()
  await daemon.close()
  fs.rmSync(home, { recursive: true, force: true })
})

async function tool(name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args }) as { content: { type: string; text: string }[]; isError?: boolean }
  return { isError: !!r.isError, text: r.content[0].text, json: () => JSON.parse(r.content[0].text) }
}

const GOOD = { channel: 'x', kind: 'reply', body: 'nice thread', sourceUrl: 'https://x.com/a/status/1' }
const BAD = { channel: 'x', kind: 'reply', body: 'no source here' }

describe('crier MCP tools', () => {
  it('lists the six tools with descriptions that state the rules', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['crier_cancel_task', 'crier_get_results', 'crier_list_tasks', 'crier_push_tasks', 'crier_render_cover', 'crier_status'],
    )
    const push = tools.find((t) => t.name === 'crier_push_tasks')!.description!
    expect(push).toMatch(/never clicks send/i)
    expect(push).toMatch(/sourceUrl/)
    expect(push).toMatch(/community/)
    expect(push).toMatch(/Xiaohongshu/)
    expect(push).toMatch(/crier_get_results/)
  })

  it('push returns one result per task, valid and invalid', async () => {
    const r = await tool('crier_push_tasks', { tasks: [GOOD, BAD] })
    expect(r.isError).toBe(false)
    const results = r.json()
    expect(results).toHaveLength(2)
    expect(results[0]).toMatchObject({ ok: true, duplicate: false })
    expect(results[1]).toMatchObject({ ok: false, reason: expect.stringMatching(/sourceUrl/) })
  })

  it('records the MCP client name as the agent', async () => {
    await tool('crier_push_tasks', { tasks: [GOOD] })
    const [t] = (await tool('crier_list_tasks')).json()
    expect(t.agent).toBe('test-ai')
  })

  it('rejects an empty or oversize task list', async () => {
    expect((await tool('crier_push_tasks', { tasks: [] })).isError).toBe(true)
    expect((await tool('crier_push_tasks', { tasks: Array(21).fill(GOOD) })).isError).toBe(true)
  })

  it('cancel then list shows cancelled; default list hides finished tasks', async () => {
    const [{ id }] = (await tool('crier_push_tasks', { tasks: [GOOD] })).json()
    expect((await tool('crier_cancel_task', { id })).json()).toEqual({ id, status: 'cancelled' })
    const cancelled = (await tool('crier_list_tasks', { status: ['cancelled'] })).json()
    expect(cancelled.map((t: { id: string; status: string }) => [t.id, t.status])).toEqual([[id, 'cancelled']])
    expect((await tool('crier_list_tasks')).json()).toEqual([])
  })

  it('cancel of an unknown task is a tool error', async () => {
    const r = await tool('crier_cancel_task', { id: 'missing' })
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/unknown task missing/)
  })

  it('get_results returns changes since a time', async () => {
    const [{ id }] = (await tool('crier_push_tasks', { tasks: [GOOD] })).json()
    const all = (await tool('crier_get_results')).json()
    expect(all.map((x: { id: string }) => x.id)).toEqual([id])
    expect((await tool('crier_get_results', { since: '2999-01-01T00:00:00Z' })).json()).toEqual([])
  })

  it('status shows the extension is not connected', async () => {
    expect((await tool('crier_status')).json()).toMatchObject({ extensionConnected: false, paired: false, pending: 0 })
  })

  it('tool calls fail clearly when the daemon is gone', async () => {
    await daemon.close()
    const r = await tool('crier_status')
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/crier/i)
  })

  it('render_cover returns the image path, and reports a failure as a tool error', async () => {
    const r = await tool('crier_render_cover', { layout: 'headline', title: 'Hi' })
    expect(r.isError).toBe(false)
    expect(r.json().path).toBe('/covers/x.png')
    expect(rendered).toEqual([{ layout: 'headline', title: 'Hi' }])
    const bad = await tool('crier_render_cover', { layout: 'headline', title: 'boom' })
    expect(bad.isError).toBe(true)
    expect(bad.text).toMatch(/cover failed/)
  })
})
