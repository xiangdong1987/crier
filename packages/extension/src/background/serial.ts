/** Serialize runs of `fn`: overlapping calls coalesce into exactly one extra run after the current one. */
export function createSerialRunner(fn: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null
  let rerun = false

  async function loop(): Promise<void> {
    do {
      rerun = false
      try {
        await fn()
      } catch {
        // never throw out of the scheduler
      }
    } while (rerun)
  }

  return () => {
    if (!running) {
      running = loop().finally(() => {
        running = null
      })
      return running
    }
    rerun = true
    return running
  }
}
