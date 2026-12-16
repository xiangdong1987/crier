import { en } from './en'
import { zh } from './zh'

export function t(key: string, vars?: Record<string, string | number>): string {
  const lang = typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('zh') ? zh : en
  const dict = lang as Record<string, string>
  const text = dict[key] ?? (en as Record<string, string>)[key] ?? key
  return vars ? text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : text
}
