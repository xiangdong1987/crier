import { defineConfig } from 'wxt'

// CRIER_STORE=1 builds the Chrome Web Store package: the store assigns its own ID and refuses a manifest `key`.
const store = process.env.CRIER_STORE === '1'

export default defineConfig({
  outDir: store ? '.output-store' : '.output',
  zip: { artifactTemplate: store ? 'crier-extension-{{version}}-store.zip' : 'crier-extension-{{version}}-dev.zip' },
  srcDir: 'src',
  publicDir: 'src/public',
  modules: ['@wxt-dev/module-vue'],
  manifest: {
    // Public key only: it pins the extension ID to hffkcogcdjkdefihffnankihckimdpil, which crier-mcp pairing expects.
    key: store ? undefined : 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqRl0qTSHsrYp368m2CbhJzWZPchBeKvrFxeLgss5VeWdliIY9cM4anxvpM/D8s78D79rVnrV0jDiLed5+CptyhbBfdT4wIZiY2zS+mdaBp6ffTCZtGrYZ13gbpXcKXjje1pmOnjPqg7uYiVBjhv/vEqvqyM1VRojtsPvXm3+/MOI3kYlNkQJH/jk42z54X0NnUkSXj51uaaj+/lpFFJS2XgBHX+giG9FZ0iCJuvBeCnMlIirDG29aYbd9t5rZIxiCuHn0XoovERedSXOsv7Ws2iPF45t+J8kg0eiPR5L5TGvemGwP/zDmMa5rGqnNpGlEQ5gg+yi/FE4k8cZKwolzQIDAQAB',
    name: 'Crier',
    description: 'Posting tasks from your local AI: fill them into compose pages, you click send.',
    icons: { 16: '/icon/16.png', 32: '/icon/32.png', 48: '/icon/48.png', 128: '/icon/128.png' },
    action: { default_icon: { 16: '/icon/16.png', 32: '/icon/32.png', 48: '/icon/48.png', 128: '/icon/128.png' } },
    // alarms: wakes the worker to reconnect to the local daemon; MV3's default CSP does not restrict connect-src.
    permissions: ['storage', 'sidePanel', 'alarms', 'notifications', 'contextMenus'],
    host_permissions: [
      'https://x.com/*',
      'https://twitter.com/*',
      'https://www.reddit.com/*',
      'https://creator.xiaohongshu.com/*',
      'ws://127.0.0.1/*',
      // Pairing without a terminal: POST http://127.0.0.1:<port>/pair-code on the local daemon.
      'http://127.0.0.1/*',
    ],
  },
})
