import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

export function crierHome(): string {
  const dir = process.env.CRIER_HOME ?? path.join(os.homedir(), '.crier')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

export async function writeJsonAtomic(file: string, data: unknown, mode = 0o600): Promise<void> {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  const fh = await fs.promises.open(tmp, 'w', mode)
  try {
    await fh.writeFile(JSON.stringify(data, null, 2))
    await fh.sync()
  } catch (e) {
    await fh.close()
    await fs.promises.rm(tmp, { force: true })
    throw e
  }
  await fh.close()
  try {
    await fs.promises.rename(tmp, file)
  } catch (e) {
    await fs.promises.rm(tmp, { force: true })
    throw e
  }
}
