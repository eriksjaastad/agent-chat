import type { Seen } from './threads'

// What each identity has read, per conversation, kept in this browser (it holds timestamps, no keys).
const seenKey = (identity: string) => `agent-chat-seen:${identity}`
const sinceKey = (identity: string) => `agent-chat-since:${identity}`

export function loadSeen(identity: string): Seen {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(seenKey(identity)) ?? '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Seen) : {}
  } catch {
    return {} // a corrupt entry only costs the unread marks; it is rewritten on the next read
  }
}

/** Save read marks, keeping the later mark where another tab has read further. */
export function saveSeen(identity: string, seen: Seen): void {
  const merged = { ...loadSeen(identity) }
  // Marks are server timestamps in one ISO format, so string order is time order.
  for (const [k, ts] of Object.entries(seen)) if (!merged[k] || ts > merged[k]) merged[k] = ts
  localStorage.setItem(seenKey(identity), JSON.stringify(merged))
}

/**
 * The newest message when this browser first opened the window as `identity`: older history never
 * counts as unread. It is a server timestamp, so the browser's clock can't shift it.
 */
export function firstSeen(identity: string, newestTs: string): string {
  const stored = localStorage.getItem(sinceKey(identity))
  if (stored !== null) return stored
  localStorage.setItem(sinceKey(identity), newestTs)
  return newestTs
}
