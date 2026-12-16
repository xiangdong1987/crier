import type { StorageArea } from './storage'

export function memoryArea(): StorageArea {
  const data: Record<string, unknown> = {}
  return {
    async get(key) {
      return key in data ? { [key]: structuredClone(data[key]) } : {}
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) data[k] = structuredClone(v)
    },
    async remove(key) {
      delete data[key]
    },
  }
}
