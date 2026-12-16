import { defineConfig } from 'wxt'

export default defineConfig({
  modules: ['@wxt-dev/module-vue'],
  manifest: {
    name: 'Crier',
    description: 'List marketing drafts in a side panel and fill them into compose pages.',
    permissions: ['storage', 'sidePanel', 'alarms', 'tabs'],
    host_permissions: [
      'https://x.com/*',
      'https://twitter.com/*',
      'https://www.reddit.com/*',
      'https://creator.xiaohongshu.com/*',
    ],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
  },
})
