import fs from 'node:fs'
import path from 'node:path'
import { IMAGE_MIME, MAX_IMAGE_BYTES, imageExt } from '@crier/protocol'

/** Raw bytes per image_chunk; base64 keeps each frame well under the 256 KB payload cap. */
export const CHUNK_BYTES = 128 * 1024

export const imagesRoot = (home: string) => path.join(home, 'images')
const taskDir = (home: string, id: string) => path.join(imagesRoot(home), id)

/**
 * Copy a task's images into home/images/<id>/<index>.<ext> (dir 700, files 600).
 * On any failure nothing is left behind and the reason names the image.
 */
export async function stageImages(home: string, id: string, sources: string[]): Promise<{ ok: true } | { ok: false; reason: string }> {
  const dir = taskDir(home, id)
  await fs.promises.mkdir(imagesRoot(home), { recursive: true, mode: 0o700 })
  await fs.promises.mkdir(dir, { mode: 0o700 })
  try {
    for (const [i, src] of sources.entries()) {
      let size: number
      try {
        const st = await fs.promises.stat(src)
        if (!st.isFile()) return await fail(dir, `images[${i}]: not a file: ${src}`)
        size = st.size
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code
        return await fail(dir, `images[${i}]: ${code === 'ENOENT' ? 'file not found' : `cannot read (${code})`}: ${src}`)
      }
      if (size > MAX_IMAGE_BYTES) return await fail(dir, `images[${i}]: larger than 10 MB: ${src}`)
      if (size === 0) return await fail(dir, `images[${i}]: empty file: ${src}`)
      const dest = path.join(dir, `${i}.${imageExt(src)}`)
      try {
        await fs.promises.copyFile(src, dest)
        await fs.promises.chmod(dest, 0o600)
      } catch (e) {
        return await fail(dir, `images[${i}]: cannot read (${(e as NodeJS.ErrnoException).code}): ${src}`)
      }
    }
    return { ok: true }
  } catch (e) {
    return await fail(dir, `images: could not save (${(e as Error).message})`)
  }
}

async function fail(dir: string, reason: string): Promise<{ ok: false; reason: string }> {
  await fs.promises.rm(dir, { recursive: true, force: true })
  return { ok: false, reason }
}

export async function dropImages(home: string, id: string): Promise<void> {
  await fs.promises.rm(taskDir(home, id), { recursive: true, force: true })
}

/** The stored file for image `index` of a task, with its mime type; null when absent. */
export async function readImage(home: string, id: string, index: number): Promise<{ mime: string; data: Buffer } | null> {
  let names: string[]
  try {
    names = await fs.promises.readdir(taskDir(home, id))
  } catch {
    return null
  }
  const name = names.find((n) => n.startsWith(`${index}.`))
  const ext = name?.slice(String(index).length + 1) ?? ''
  if (!name || !(ext in IMAGE_MIME)) return null
  return { mime: IMAGE_MIME[ext], data: await fs.promises.readFile(path.join(taskDir(home, id), name)) }
}

/** Remove image folders of tasks not in `keep` (finished, purged or never saved). */
export async function pruneImages(home: string, keep: Set<string>): Promise<void> {
  let ids: string[]
  try {
    ids = await fs.promises.readdir(imagesRoot(home))
  } catch {
    return
  }
  for (const id of ids) if (!keep.has(id)) await dropImages(home, id)
}
