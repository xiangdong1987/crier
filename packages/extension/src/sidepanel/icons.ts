import type { StoredTask } from '@crier/protocol'

type Channel = StoredTask['channel']
type Status = StoredTask['status']

// Simple glyphs drawn for Crier (a letter or shape on a brand-colored tile), not the platforms' logo artwork.
const tile = (fill: string, inner: string) =>
  `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect width="16" height="16" rx="4" style="fill:${fill}"/>${inner}</svg>`
const letter = (ch: string, size = 10) =>
  `<text x="8" y="8.4" text-anchor="middle" dominant-baseline="middle" font-size="${size}" font-weight="600" font-family="-apple-system, system-ui, sans-serif" fill="#fff">${ch}</text>`

const PLATFORM: Record<Channel, string> = {
  // X: two crossing strokes on a near-black tile (light tile in dark mode, via the CSS variable).
  x: tile('var(--icon-x-bg)', '<path d="M5 4.5 11 11.5M11 4.5 5 11.5" style="stroke:var(--icon-x-fg)" stroke-width="1.6" stroke-linecap="round"/>'),
  // Reddit: a round face on orange.
  reddit:
    '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="8" fill="#ff4500"/>' +
    '<ellipse cx="8" cy="9.2" rx="4.4" ry="3.1" fill="#fff"/><circle cx="6.4" cy="9" r=".75" fill="#ff4500"/><circle cx="9.6" cy="9" r=".75" fill="#ff4500"/>' +
    '<circle cx="10.6" cy="4.2" r=".9" fill="#fff"/><path d="M8 6.2 8.7 3.9l1.9.3" stroke="#fff" stroke-width=".7" fill="none"/></svg>',
  xiaohongshu: tile('#ff2442', letter('书', 9.5)),
  v2ex: tile('#333', letter('V')),
  hn: tile('#ff6600', letter('Y')),
}

export const platformIcon = (c: Channel): string => PLATFORM[c] ?? tile('#888', letter('?'))

const stroke = (d: string) =>
  `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`

const STATUS: Partial<Record<Status, string>> = {
  posted: stroke('<circle cx="8" cy="8" r="6.25"/><path d="m5.4 8.2 1.8 1.8 3.4-3.6"/>'),
  skipped: stroke('<circle cx="8" cy="8" r="6.25"/><path d="M5.6 10.4 10.4 5.6"/>'),
  expired: stroke('<circle cx="8" cy="8" r="6.25"/><path d="M8 5v3.2l2 1.3"/>'),
  cancelled: stroke('<circle cx="8" cy="8" r="6.25"/><path d="m6 6 4 4M10 6l-4 4"/>'),
}

export const statusIcon = (s: Status): string => STATUS[s] ?? ''

export const gearIcon = stroke(
  '<circle cx="8" cy="8" r="2.1"/><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1"/>',
)
export const copyIcon = stroke('<rect x="5.5" y="5.5" width="8" height="8" rx="1.8"/><path d="M10.5 3.6V3.3A1.3 1.3 0 0 0 9.2 2H3.3A1.3 1.3 0 0 0 2 3.3v5.9a1.3 1.3 0 0 0 1.3 1.3h.3"/>')
export const checkIcon = stroke('<path d="m3.5 8.4 2.9 2.9 6.1-6.6"/>')
export const chevronIcon = stroke('<path d="m6 4 4 4-4 4"/>')
/** A magnifier: take a post apart. */
export const learnIcon = stroke('<circle cx="7" cy="7" r="4.2"/><path d="m10.2 10.2 3.3 3.3"/>')
