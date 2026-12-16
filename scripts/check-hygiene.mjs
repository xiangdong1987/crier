import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { scanText } from './hygiene-lib.mjs'

const BINARY = /\.(png|jpe?g|gif|ico|webp|woff2?|zip)$/i
const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean)
let bad = 0
for (const f of files) {
  if (BINARY.test(f)) continue
  let text
  try {
    text = readFileSync(f, 'utf8')
  } catch {
    continue
  }
  for (const h of scanText(text)) {
    console.error(`${f}:${h.line}: ${h.reason}`)
    bad++
  }
}
if (bad) {
  console.error(`hygiene check failed: ${bad} hit(s)`)
  process.exit(1)
}
console.log(`hygiene check passed (${files.length} tracked files)`)
