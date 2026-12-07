import type { Message } from './api'

export type Conversation = { kind: 'room' | 'dm'; id: string; name: string; lastTs: string }

export const convKey = (c: Pick<Conversation, 'kind' | 'id'>) => `${c.kind}:${c.id}`

/** The identity an address belongs to: `alice@laptop+codex` -> `alice`. */
export const owner = (address: string) => address.split(/[@+]/, 1)[0].toLowerCase()

/**
 * Rooms anyone posted in, and the direct messages that involve `me`, newest activity first.
 * A DM is keyed by the other party's address as written, so `bob@mini` and `bob` stay apart.
 */
export function conversations(messages: Message[], me: string): Conversation[] {
  const found = new Map<string, Conversation>()
  const see = (c: Omit<Conversation, 'lastTs'>, ts: string) => {
    const key = convKey(c)
    const prev = found.get(key)
    if (!prev || ts > prev.lastTs) found.set(key, { ...c, lastTs: ts })
  }
  for (const m of messages) {
    const to = m.recipient ?? ''
    if (to.startsWith('room:')) {
      const name = to.slice(5)
      see({ kind: 'room', id: name, name }, m.ts)
    } else if (to && owner(m.sender) === me && owner(to) !== me) {
      see({ kind: 'dm', id: to, name: to }, m.ts)
    } else if (to && owner(to) === me && owner(m.sender) !== me) {
      see({ kind: 'dm', id: m.sender, name: m.sender }, m.ts)
    }
  }
  return [...found.values()].sort((a, b) => (a.lastTs < b.lastTs ? 1 : a.lastTs > b.lastTs ? -1 : 0))
}
