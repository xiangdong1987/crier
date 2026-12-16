import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

export function crierHome(): string {
  const fallback = path.join(os.homedir(), '.crier')
  const dir = process.env.CRIER_HOME ?? fallback
  const created = fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  // Tighten only a directory we own: one just created, or the default ~/.crier. Leave an existing CRIER_HOME alone.
  if (created !== undefined || dir === fallback) fs.chmodSync(dir, 0o700)
  return dir
}

export async function writeJsonAtomic(file: string, data: unknown, mode = 0o600): Promise<void> {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  const fh = await fs.promises.open(tmp, 'w', mode)
  let ok = false
  try {
    try {
      await fh.writeFile(JSON.stringify(data, null, 2))
      await fh.sync()
    } finally {
      await fh.close()
    }
    await fs.promises.rename(tmp, file)
    ok = true
  } finally {
    if (!ok) await fs.promises.rm(tmp, { force: true })
  }
}
