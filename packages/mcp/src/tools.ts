import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { CHANNELS, TASK_STATUSES } from '@crier/protocol'
import type { AgentClient } from './agentClient.ts'
import { renderCover } from './cover.ts'

const ABOUT = 'Crier is a local outbox: you draft posts, a human reviews them in the Crier Chrome extension and posts them. ' +
  'Crier never clicks send; the human posts.'

const RULES = 'Rules: reply tasks need sourceUrl (the post being replied to). ' +
  'Reddit originals need title and community (subreddit name without r/). ' +
  'Xiaohongshu and V2EX originals need title. ' +
  'Xiaohongshu tasks may carry images: 1 to 9 absolute local paths (png, jpg, jpeg or webp, at most 10 MB each), uploaded for the human; ' +
  'Make a cover with crier_render_cover and pass its path in images; ' +
  'without images Crier falls back to a plain text-card cover made from the title.'

// Field shapes only; the daemon does the authoritative validation and answers per task.
const TaskInputShape = z.object({
  channel: z.enum(CHANNELS).describe('Where it will be posted: x, reddit, xiaohongshu, v2ex or hn'),
  kind: z.enum(['reply', 'original']).describe('reply = answer an existing post; original = a new post'),
  body: z.string().describe('The text to post'),
  title: z.string().optional().describe('Post title (required for Reddit, Xiaohongshu and V2EX originals)'),
  community: z.string().optional().describe('Reddit community name without r/ (required for Reddit originals)'),
  sourceUrl: z.string().optional().describe('URL of the post being replied to (required for replies)'),
  sourceSummary: z.string().optional().describe('Short summary of the source post, shown to the human'),
  reason: z.string().optional().describe('Why this is worth posting, shown to the human'),
  expiresAt: z.string().optional().describe('ISO 8601 time after which the task expires (default: 48 h for replies, 7 days for originals)'),
  externalId: z.string().optional().describe('Your own id for deduplication; pushing the same externalId again returns the existing task'),
  images: z.array(z.string()).optional().describe('Xiaohongshu only: 1 to 9 absolute paths of local png/jpg/jpeg/webp images (max 10 MB each); copied at push time'),
})

function ok(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
}

async function run(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return ok(await fn())
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: `Crier error: ${(e as Error).message}` }] }
  }
}

export function registerTools(
  server: McpServer, client: AgentClient, agentName: () => string,
  render: (input: unknown) => Promise<unknown> = renderCover,
): void {
  server.registerTool('crier_push_tasks', {
    description: `${ABOUT} Push 1 to 20 draft posts into the Crier outbox. ${RULES} ` +
      'Returns one result per task in order: {ok:true,id,duplicate} or {ok:false,reason}; fix and re-push rejected ones. ' +
      'Use crier_get_results later to learn what was actually posted.',
    inputSchema: { tasks: z.array(TaskInputShape).min(1).max(20).describe('1 to 20 tasks') },
  }, ({ tasks }) => run(() => client.call('push', { tasks, agent: agentName().trim().slice(0, 100) || 'AI' })))

  server.registerTool('crier_render_cover', {
    description: `${ABOUT} Render a 1080x1440 cover image locally (headless Chrome) for a Xiaohongshu post, ` +
      'then pass the returned path in the task images. Layout headline: one big title, wrap *a phrase* in asterisks to highlight it, ' +
      'optional subtitle. Layout steps: a title and 2 to 4 numbered points. Keep it short: a title line of about 7 CJK characters ' +
      '(or 14 Latin), points under 13 CJK characters. Covers are deleted after a day; push the task right away.',
    inputSchema: {
      layout: z.enum(['headline', 'steps']).describe('headline = big statement; steps = title plus numbered points'),
      title: z.string().describe('Up to 40 characters; use \\n to break lines; on headline, *word* highlights'),
      subtitle: z.string().optional().describe('headline only, up to 80 characters'),
      points: z.array(z.string()).optional().describe('steps only: 2 to 4 points, up to 30 characters each'),
      tag: z.string().optional().describe('Small label above the title, up to 12 characters'),
      footer: z.string().optional().describe('Small line at the bottom, up to 24 characters'),
    },
  }, (input) => run(() => render(input)))

  server.registerTool('crier_list_tasks', {
    description: `${ABOUT} List tasks in the outbox. Without status, lists unfinished tasks (pending and opened).`,
    inputSchema: { status: z.array(z.enum(TASK_STATUSES)).optional().describe('Statuses to include: pending, opened, posted, skipped, expired, cancelled') },
  }, ({ status }) => run(() => client.call('list', { statuses: status ?? ['pending', 'opened'] })))

  server.registerTool('crier_get_results', {
    description: `${ABOUT} Get task results changed after a time: status, the posted URL, the final text the human posted, or the skip reason. ` +
      'Use this to learn what was posted. Without since, returns all.',
    inputSchema: { since: z.string().optional().describe('ISO 8601 time; only results updated after it') },
  }, ({ since }) => run(() => client.call('results', { since })))

  server.registerTool('crier_cancel_task', {
    description: `${ABOUT} Withdraw a task that has not been posted yet (status pending or opened).`,
    inputSchema: { id: z.string().describe('Task id returned by crier_push_tasks') },
  }, ({ id }) => run(() => client.call('cancel', { id })))

  server.registerTool('crier_status', {
    description: `${ABOUT} Check whether the Crier extension is paired and connected, and how many tasks are pending. ` +
      'If not paired, tell the human to run `crier-mcp pair` and enter the code in the extension.',
    inputSchema: {},
  }, () => run(() => client.call('status')))
}
