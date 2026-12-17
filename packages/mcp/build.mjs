// Bundles src/cli.ts and every runtime dependency into one self-contained dist/cli.js:
// the published package has no dependencies, and `crier-mcp setup` can copy this single file to ~/.crier/app.
import fs from 'node:fs'
import { build } from 'esbuild'

const outfile = 'dist/cli.js'
await build({
  entryPoints: ['src/cli.ts'],
  outfile,
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  // ws loads these optional native speedups inside try/catch; leave them out.
  external: ['bufferutil', 'utf-8-validate'],
  // Bundled CommonJS dependencies (ws) call require() for Node built-ins.
  banner: { js: "import { createRequire as __crierRequire } from 'node:module'; const require = __crierRequire(import.meta.url);" },
  logLevel: 'warning',
})
fs.chmodSync(outfile, 0o755)
fs.copyFileSync('../../LICENSE', 'LICENSE')
