import { browser } from 'wxt/browser'

// Registered at runtime (see background/token.ts) only on the dashboard origin the user granted.
export default defineContentScript({
  registration: 'runtime',
  main() {
    const token = localStorage.getItem('token')
    if (token) void browser.runtime.sendMessage({ type: 'token:captured', token })
  },
})
