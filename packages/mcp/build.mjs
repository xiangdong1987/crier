// Bundles src/cli.ts (and the TS-source-only @crier/protocol it imports) into one dist/cli.js.
// Runtime npm dependencies stay external and are resolved from this package's node_modules.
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
  external: ['ws', 'zod', '@modelcontextprotocol/sdk'],
  logLevel: 'warning',
})
fs.chmodSync(outfile, 0o755)
