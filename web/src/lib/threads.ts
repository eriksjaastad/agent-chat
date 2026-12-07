import type { Message } from './api'
import { owner, type Conversation, convKey } from './conversations'
import { messagesIn } from './stream'

/**
 * The root of each message's reply_to chain, among the loaded messages. A reply whose parent
 * isn't loaded (older than the window) is its own root. Cycles can't happen: a reply names an
 * earlier id, but the walk is capped anyway.
 */
export function roots(messages: Message[]): Map<number, number> {
  const byId = new Map(messages.map((m) => [m.id, m]))
  const out = new Map<number, number>()
  for (const m of messages) {
    let cur = m
    for (let hops = 0; cur.reply_to !== null && byId.has(cur.reply_to) && hops < 100; hops++) cur = byId.get(cur.reply_to)!
    out.set(m.id, cur.id)
  }
  return out
}

/** How many replies hang under each root, at any depth. */
export function replyCounts(messages: Message[]): Map<number, number> {
  const counts = new Map<number, number>()
  for (const [id, root] of roots(messages)) if (id !== root) counts.set(root, (counts.get(root) ?? 0) + 1)
  return counts
}

/**
 * A thread: its root and every reply under it, oldest first. The server lets a reply name any
 * earlier message, so replies posted to another conversation than the root's are left out.
 */
export function thread(rootId: number, messages: Message[]): Message[] {
  const r = roots(messages)
  const root = messages.find((m) => m.id === rootId)
  return messages.filter((m) => r.get(m.id) === rootId && (!root || m.recipient === root.recipient))
}

export type Seen = Record<string, string> // conversation key -> newest timestamp read

/** Messages from others newer than what was last read, per conversation. A conversation never opened counts from `since`. */
export function unread(convs: Conversation[], messages: Message[], me: string, seen: Seen, since: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const c of convs) {
    const mark = seen[convKey(c)] ?? since
    const n = messagesIn(c, messages, me).filter((m) => m.ts > mark && owner(m.sender) !== me).length
    if (n) out.set(convKey(c), n)
  }
  return out
}
