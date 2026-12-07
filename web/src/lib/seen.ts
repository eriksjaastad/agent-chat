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

export const saveSeen = (identity: string, seen: Seen) => localStorage.setItem(seenKey(identity), JSON.stringify(seen))

/** When this browser first opened the window as `identity`: history older than that never counts as unread. */
export function firstSeen(identity: string, now = new Date().toISOString()): string {
  const stored = localStorage.getItem(sinceKey(identity))
  if (stored) return stored
  localStorage.setItem(sinceKey(identity), now)
  return now
}
