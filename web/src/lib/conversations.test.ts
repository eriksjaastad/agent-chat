import { describe, expect, it } from 'vitest'
import type { Message } from './api'
import { conversations, owner } from './conversations'

let id = 0
const msg = (sender: string, recipient: string | null, ts: string): Message =>
  ({ id: ++id, sender, recipient, body: 'x', priority: 'normal', reply_to: null, ts })

describe('owner', () => {
  it('drops the machine and agent qualifiers', () => {
    expect(owner('Alice@laptop+codex')).toBe('alice')
    expect(owner('bob+claude')).toBe('bob')
  })
})

describe('conversations', () => {
  it('lists every room and only the DMs that involve me, newest first', () => {
    const list = conversations([
      msg('bob', 'room:lounge', '2026-12-07T10:00:00Z'),
      msg('alice@laptop', 'bob', '2026-12-07T10:01:00Z'),
      msg('carol', 'bob', '2026-12-07T10:02:00Z'), // not mine
      msg('dave', 'alice', '2026-12-07T10:03:00Z'),
      msg('bob', 'room:ops', '2026-12-07T09:00:00Z'),
      msg('bob', null, '2026-12-07T10:04:00Z'), // a broadcast is no conversation
    ], 'alice')
    expect(list.map((c) => `${c.kind}:${c.id}`)).toEqual(['dm:dave', 'dm:bob', 'room:lounge', 'room:ops'])
  })

  it('keeps the newest timestamp per conversation and skips notes to myself', () => {
    const list = conversations([
      msg('bob', 'room:lounge', '2026-12-07T11:00:00Z'),
      msg('bob', 'room:lounge', '2026-12-07T10:00:00Z'),
      msg('alice', 'alice@mini', '2026-12-07T12:00:00Z'),
    ], 'alice')
    expect(list).toEqual([{ kind: 'room', id: 'lounge', name: 'lounge', lastTs: '2026-12-07T11:00:00Z' }])
  })
})
