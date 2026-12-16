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
    permissions: ['storage', 'sidePanel', 'alarms', 'tabs', 'notifications', 'scripting'],
    host_permissions: [
      'https://x.com/*',
      'https://twitter.com/*',
      'https://www.reddit.com/*',
      'https://creator.xiaohongshu.com/*',
    ],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
  },
})
