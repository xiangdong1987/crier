import type { Task, TaskStatus } from '../../core/task'

export interface BoardPost {
  id: string
  kind: string
  channel: string
  sourceUrl?: string | null
  sourceSummary?: string | null
  draftText: string
  finalText?: string | null
  title?: string | null
  community?: string | null
  status: string
  expiresAt: string
  publishClickedAt?: string | null
}

export interface BoardChannel {
  channel: string
  publishEnabled: boolean
}

const STATUS: Record<string, TaskStatus> = {
  PENDING: 'pending',
  PUBLISH_CLICKED: 'opened',
  NOT_FOUND: 'not_found',
}

export function mapPost(post: BoardPost, channels: BoardChannel[], dashboardUrl: string): Task | null {
  const status = STATUS[post.status]
  if (!status) return null
  return {
    id: post.id,
    kind: post.kind === 'ORIGINAL' ? 'original' : 'reply',
    channel: post.channel,
    body: post.finalText ?? post.draftText,
    title: post.title ?? null,
    community: post.community ?? null,
    sourceUrl: post.sourceUrl ?? null,
    sourceSummary: post.sourceSummary ?? null,
    status,
    expiresAt: post.expiresAt,
    openedAt: post.publishClickedAt ?? null,
    channelEnabled: channels.find((c) => c.channel === post.channel)?.publishEnabled ?? false,
    dashboardUrl: `${dashboardUrl.replace(/\/+$/, '')}/marketing`,
  }
}
