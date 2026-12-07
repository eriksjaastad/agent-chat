import { describe, expect, it } from 'vitest'
import type { Message } from './api'
import { replyCounts, roots, thread, unread } from './threads'

const msg = (id: number, sender: string, recipient: string, ts: string, reply_to: number | null = null): Message =>
  ({ id, sender, recipient, body: `m${id}`, priority: 'normal', reply_to, ts })

const chain = [
  msg(1, 'bob', 'room:ops', '2026-12-07T10:00:00Z'),
  msg(2, 'ann', 'room:ops', '2026-12-07T10:01:00Z', 1),
  msg(3, 'bob', 'room:ops', '2026-12-07T10:02:00Z', 2), // a reply to a reply
  msg(4, 'ann', 'room:ops', '2026-12-07T10:03:00Z'),
  msg(5, 'ann', 'room:ops', '2026-12-07T10:04:00Z', 99), // parent not loaded
]

describe('threads', () => {
  it('follows reply_to to the root, at any depth', () => {
    expect([...roots(chain)]).toEqual([[1, 1], [2, 1], [3, 1], [4, 4], [5, 5]])
  })
  it('counts replies per root, and a reply to an unloaded message stands alone', () => {
    expect([...replyCounts(chain)]).toEqual([[1, 2]])
  })
  it('collects a thread in order', () => {
    expect(thread(1, chain).map((m) => m.id)).toEqual([1, 2, 3])
  })
  it('leaves out a reply posted to another conversation, and does not count it', () => {
    const stray = msg(9, 'carl', 'room:elsewhere', '2026-12-07T10:09:00Z', 1)
    expect(thread(1, [...chain, stray]).map((m) => m.id)).toEqual([1, 2, 3])
    expect(replyCounts([...chain, stray]).get(1)).toBe(2)
  })
  it('keeps both directions of a direct-message thread', () => {
    const dm = [
      msg(20, 'webshop', 'alice', '2026-12-07T11:00:00Z'),
      msg(21, 'alice', 'webshop', '2026-12-07T11:01:00Z', 20),
      msg(22, 'webshop', 'alice', '2026-12-07T11:02:00Z', 21),
      msg(23, 'carl', 'alice', '2026-12-07T11:03:00Z', 20), // another DM naming the same root
    ]
    expect(thread(20, dm).map((m) => m.id)).toEqual([20, 21, 22])
    expect(replyCounts(dm).get(20)).toBe(2)
  })
})

describe('unread', () => {
  const convs = [
    { kind: 'room' as const, id: 'ops', name: 'ops', lastTs: '' },
    { kind: 'dm' as const, id: 'bob', name: 'bob', lastTs: '' },
  ]
  const all = [
    ...chain,
    msg(6, 'bob', 'alice', '2026-12-07T10:05:00Z'),
    msg(7, 'alice', 'bob', '2026-12-07T10:06:00Z'), // mine: never unread
    msg(8, 'bob', 'alice', '2026-12-07T10:07:00Z'),
  ]
  it('counts others\' messages after the last read mark', () => {
    const n = unread(convs, all, 'alice', { 'room:ops': '2026-12-07T10:02:00Z' }, '2026-12-07T10:05:30Z')
    expect([...n]).toEqual([['room:ops', 2], ['dm:bob', 1]])
  })
})
