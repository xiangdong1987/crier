import { defineConfig } from 'wxt'

export default defineConfig({
  srcDir: 'src',
  publicDir: 'src/public',
  modules: ['@wxt-dev/module-vue'],
  manifest: {
    name: 'Crier',
    description: 'List marketing drafts in a side panel and fill them into compose pages.',
    icons: { 16: '/icon/16.png', 32: '/icon/32.png', 48: '/icon/48.png', 128: '/icon/128.png' },
    action: { default_icon: { 16: '/icon/16.png', 32: '/icon/32.png', 48: '/icon/48.png', 128: '/icon/128.png' } },
    // alarms: wakes the worker to reconnect to the local daemon; MV3's default CSP does not restrict connect-src.
    permissions: ['storage', 'sidePanel', 'alarms', 'notifications'],
    host_permissions: [
      'https://x.com/*',
      'https://twitter.com/*',
      'https://www.reddit.com/*',
      'https://creator.xiaohongshu.com/*',
      'ws://127.0.0.1/*',
    ],
  },
})
