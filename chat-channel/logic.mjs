// Pure decisions for the board-chat channel server: which chat messages wake
// this tab, the delivery watchdog and presence staleness. No I/O, so node:test covers it.

// The one room the channel follows. Any web page that shows this room must use the same name.
export const ROOM = 'chat'
// Rooms a tab follows: the main room, and chat-test where automated dialogue checks post.
// A reply goes back to the room its message came from.
export const ROOMS = [ROOM, 'chat-test']
export const SELFTEST_MS = 60_000 // how long the self-test waits for chat_ready
export const REPLY_MS = 5 * 60_000 // how long a direct message/@mention may go unanswered
export const STALE_MS = 30_000 // a presence file older than this means the tab is gone

// Characters that change what a reader sees without being seen themselves (the
// same set as identity.inert in Python): controls, format characters such as
// zero-width and bidi overrides, line and paragraph separators, lone surrogates.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu
const escape = (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`

/**
 * Message text that reaches Claude as itself. Hidden characters show as \uXXXX, and a
 * `<` that opens a channel tag shows as <, so a body can't close its own channel
 * event and open a fake one from another sender. With multiline, newlines and tabs stay
 * (a body); without it (a sender, a room name) only tabs do.
 */
export function inert(text, multiline = false) {
  return String(text ?? '')
    .replace(HIDDEN, (c) => ((c === '\t' || (multiline && c === '\n')) ? c : escape(c)))
    .replace(/<(?=\/?\s*channel)/gi, '\\u003c')
}

// A human's address: a bare name, the same rule as identity.human_address().
const HUMAN_NAME = /^[A-Za-z0-9._-]*$/

/**
 * The person whose untargeted room post wakes every tab: AGENT_CHAT_HUMAN from `env`,
 * lowercased, or null when unset or empty (then no untargeted post wakes a tab).
 * Throws on a value that is not a bare name; the value is not echoed.
 */
export function humanOf(env) {
  const value = String(env.AGENT_CHAT_HUMAN ?? '').trim()
  if (!HUMAN_NAME.test(value)) throw new Error("AGENT_CHAT_HUMAN must be a bare name: letters, digits, '.', '_', '-'")
  return value ? value.toLowerCase() : null
}

// The same @mention rule as chat.py's MENTION and mentions(), for posts stored without
// mention metadata (the web composer and direct API posts send none). Python's \w is
// Unicode (letters, digits, _), so `josé@example.com` is no mention there and none here.
const MENTION = /(?<![\p{L}\p{N}_@.-])@([A-Za-z0-9][A-Za-z0-9_-]*)/gu

/** `me@laptop` -> `me`; mentions are stored as bare lowercase names. */
const bare = (address) => String(address).split('@')[0].toLowerCase()

/** Mentions of a stored room post: its metadata list (object or JSON string) plus any @name in its body. */
export function mentionsOf(m) {
  let meta = m.metadata
  if (typeof meta === 'string') {
    try { meta = JSON.parse(meta) } catch { meta = null }
  }
  const listed = Array.isArray(meta?.mentions) ? meta.mentions.map((x) => String(x)) : []
  const written = [...String(m.body ?? '').matchAll(MENTION)].map((x) => x[1].toLowerCase().replace(/[-_]+$/, ''))
  return [...new Set([...listed, ...written].map((x) => x.toLowerCase()))].filter(Boolean)
}

/**
 * What a message means for `me`: 'dm', 'room' (for everyone), 'mention' (@me), or null.
 * `source` says where it was fetched: 'inbox' or 'room'. Own posts, broadcasts, other
 * rooms, room posts that only @mention someone else, and untargeted room posts from
 * anyone but `human` (humanOf) are null.
 */
export function classify(m, me, source, human = null) {
  if (bare(m.sender ?? '') === bare(me)) return null
  const recipient = m.recipient ?? ''
  if (source === 'inbox') return recipient && !recipient.startsWith('room:') ? 'dm' : null
  if (!ROOMS.some((r) => recipient === `room:${r}`)) return null
  const mentions = mentionsOf(m)
  // Only the human's untargeted post is for every tab; an agent's would let two tabs
  // answer each other in a loop (#9574). Hermes and Saga follow the same rule.
  if (mentions.length === 0) return human && bare(m.sender ?? '') === human ? 'room' : null
  return mentions.includes(bare(me)) ? 'mention' : null
}

/**
 * Events to push, oldest first: messages that reached me, were sent after `startMs`,
 * and are not in `delivered` yet. Delivery is by time, not by a first read, so a failed
 * poll or push loses nothing: the caller adds an id to `delivered` only after its push.
 */
export function newEvents({ inbox, room, me, delivered, startMs, human = null }) {
  const tagged = [
    ...inbox.map((m) => ({ m, source: 'inbox' })),
    ...room.map((m) => ({ m, source: 'room' })),
  ].filter(({ m }) => !delivered.has(String(m.id)) && Date.parse(m.ts) > startMs)
    .sort((a, b) => a.m.id - b.m.id)
  const events = []
  for (const { m, source } of tagged) {
    const kind = classify(m, me, source, human)
    if (kind) events.push({ m, kind })
  }
  return events
}

/** The newest `ts` (original string) among rows, or `fallback` when there are none. */
export function newestTs(rows, fallback) {
  let best = fallback
  for (const { ts } of rows) if (!Number.isNaN(Date.parse(ts)) && (best === fallback || Date.parse(ts) > Date.parse(best))) best = ts
  return best
}

/**
 * Every row newer than `since`, oldest first. fetchPage(from) answers the OLDEST `page`
 * rows after `from`, so each next page starts right after the last and none is skipped
 * however many broadcasts land between polls. Stops after maxPages; the cursor then
 * sits at the newest row fetched and the next poll carries on from there.
 */
export async function fetchForward(fetchPage, since, page, maxPages = 20) {
  const rows = []
  for (let from = since, pages = 0; pages < maxPages; pages += 1) {
    const got = await fetchPage(from)
    rows.push(...got)
    if (got.length < page) break
    const next = newestTs(got, from)
    if (next === from) break // a whole page at one ts: nothing newer to page to
    from = next
  }
  return rows
}

/** Does this kind of message demand an answer (so the watchdog times it)? */
export const needsReply = (kind) => kind === 'dm' || kind === 'mention'

/** Watchdog state: `pending` maps msg_id -> deadline (ms epoch). */
export function addPending(pending, id, now, replyMs = REPLY_MS) {
  return new Map(pending).set(String(id), now + replyMs)
}

export const isOverdue = (pending, now) => [...pending.values()].some((due) => now >= due)

/** A successful reply answers its message and clears every overdue one ("a later reply clears it"). */
export function onReply(pending, id, now) {
  const next = new Map()
  for (const [k, due] of pending) if (k !== String(id) && now < due) next.set(k, due)
  return next
}

/**
 * The single status shown in presence. `phase` is 'selftest' | 'live' | 'no-channel'.
 * error outranks the rest; then no-channel (the tab can't hear us at all).
 */
export function statusOf({ phase, failures, pending, now, maxFailures = 3 }) {
  if (failures >= maxFailures) return 'error' // a server that can't reach the client outranks what the tab hears
  if (phase === 'no-channel') return 'no-channel'
  if (phase === 'selftest') return 'starting'
  return isOverdue(pending, now) ? 'not-replying' : 'live'
}

/** A reader treats a presence record as gone when its seen_at is too old (or unreadable). */
export function isStale(seenAt, now, staleMs = STALE_MS) {
  const t = Date.parse(seenAt)
  return Number.isNaN(t) || now - t > staleMs
}

/** On startup, a presence file is swept only when it is stale AND its process is dead. */
export const shouldSweep = (record, now, pidAlive) => isStale(record?.seen_at, now) && !pidAlive
