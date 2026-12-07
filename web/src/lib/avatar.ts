const COLOURS = 8 // --avatar-0 .. --avatar-7 in index.css

/** A stable colour for an address: the same identity looks the same everywhere. */
export function avatarColour(address: string): string {
  let h = 0
  for (const ch of address.toLowerCase()) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  return `var(--avatar-${h % COLOURS})`
}

/** One or two letters: `web-shop` -> `WS`, `alice@laptop` -> `A`. */
export function initials(address: string): string {
  const base = address.replace(/^room:/, '').split(/[@+]/, 1)[0]
  const parts = base.split(/[-_.]/).filter(Boolean)
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : base.slice(0, 1)
  return letters.toUpperCase() || '?'
}
