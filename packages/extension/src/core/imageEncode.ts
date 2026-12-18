import { fitImage } from '../content/composer'

/** Re-encodes an image as JPEG within the daemon's size limit (white background); null when it cannot be made to fit. */
export async function encodeForAi(blob: Blob, doc: Document = document): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(blob)
    try {
      const natural = Math.max(bitmap.width, bitmap.height)
      return await fitImage(natural, async (maxSide, quality) => {
        const k = Math.min(1, maxSide / natural)
        const canvas = doc.createElement('canvas')
        canvas.width = Math.max(1, Math.round(bitmap.width * k))
        canvas.height = Math.max(1, Math.round(bitmap.height * k))
        const ctx = canvas.getContext('2d')
        if (ctx) {
          // JPEG has no alpha: transparent pixels would turn black.
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        }
        return canvas.toDataURL('image/jpeg', quality).split(',')[1] ?? ''
      })
    } finally {
      bitmap.close()
    }
  } catch {
    return null
  }
}
