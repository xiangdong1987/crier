import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { WxtVitest } from 'wxt/testing/vitest-plugin'

export default defineConfig({
  // vitest's bundled vite types lag the vite these plugins are typed against; the plugins work with both.
  plugins: [vue(), WxtVitest()] as any[],
  test: {
    environment: 'happy-dom',
    include: ['src/**/*.test.ts'],
  },
})
