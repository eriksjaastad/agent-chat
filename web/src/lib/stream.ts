import type { Message } from './api'
import { owner, type Conversation } from './conversations'

/** The messages of one conversation, oldest first. */
export function messagesIn(conv: Conversation, messages: Message[], me: string): Message[] {
  if (conv.kind === 'room') return messages.filter((m) => m.recipient === `room:${conv.id}`)
  return messages.filter((m) =>
    (m.sender === conv.id && m.recipient !== null && owner(m.recipient) === me) ||
    (m.recipient === conv.id && owner(m.sender) === me))
}

export type Row = { message: Message; head: boolean }

const GROUP_MS = 7 * 60 * 1000

/** Discord-style runs: a sender's messages within a few minutes share one header. */
export function rows(messages: Message[]): Row[] {
  return messages.map((m, i) => {
    const prev = messages[i - 1]
    const head = !prev || prev.sender !== m.sender ||
      Date.parse(m.ts) - Date.parse(prev.ts) > GROUP_MS || Boolean(m.reply_to)
    return { message: m, head }
  })
}

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' })
const date = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

/** "Today at 9:41", "Yesterday at …", a weekday within the week, then an absolute date. */
export function when(ts: string, now = new Date()): string {
  const d = new Date(ts)
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000)
  if (days <= 0) return `Today at ${time.format(d)}`
  if (days === 1) return `Yesterday at ${time.format(d)}`
  if (days < 7) return `${weekday.format(d)} at ${time.format(d)}`
  return `${date.format(d)}, ${time.format(d)}`
}

export const shortTime = (ts: string) => time.format(new Date(ts))

// Characters that can hide or reorder text: controls and bidi overrides. Line breaks and tabs stay;
// the zero-width joiner stays because emoji sequences need it.
const HIDDEN = /[\p{Cc}​‌‎‏‪-‮⁠-⁤⁦-⁩﻿]/gu

/** Text as the reader should see it: hidden characters shown as \uXXXX escapes. */
export const visible = (text: string) =>
  text.replace(HIDDEN, (c) => (c === '\n' || c === '\t' ? c : `\\u${c.codePointAt(0)!.toString(16).padStart(4, '0')}`))
