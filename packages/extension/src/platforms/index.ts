import type { Channel } from '../core/task'
import { copyOnlyAdapter } from './copy-only/adapter'
import { redditAdapter } from './reddit/adapter'
import type { PlatformAdapter } from './types'
import { xAdapter } from './x/adapter'
import { xiaohongshuAdapter } from './xiaohongshu/adapter'

export function adapterFor(channel: Channel): PlatformAdapter {
  switch (channel) {
    case 'x': return xAdapter
    case 'reddit': return redditAdapter
    case 'xiaohongshu': return xiaohongshuAdapter
    default: return copyOnlyAdapter
  }
}
