import { describe, expect, it } from 'vitest'
import type { Message } from './api'
import { messagesIn, rows, visible, when } from './stream'

let id = 0
const msg = (sender: string, recipient: string | null, ts: string, extra: Partial<Message> = {}): Message =>
  ({ id: ++id, sender, recipient, body: `m${id}`, priority: 'normal', reply_to: null, ts, ...extra })

describe('messagesIn', () => {
  const all = [
    msg('bob', 'room:ops', '2026-12-07T10:00:00Z'),
    msg('billing@mini', 'alice', '2026-12-07T10:01:00Z'),
    msg('alice+codex', 'billing@mini', '2026-12-07T10:02:00Z'),
    msg('billing', 'alice', '2026-12-07T10:03:00Z'), // another address of the same identity: its own DM
    msg('billing@mini', 'carol', '2026-12-07T10:04:00Z'), // not mine
  ]
  it('keeps a room to its own posts', () => {
    expect(messagesIn({ kind: 'room', id: 'ops', name: 'ops', lastTs: '' }, all, 'alice').map((m) => m.sender)).toEqual(['bob'])
  })
  it('keeps a DM to the two parties, both directions', () => {
    const dm = messagesIn({ kind: 'dm', id: 'billing@mini', name: 'billing@mini', lastTs: '' }, all, 'alice')
    expect(dm.map((m) => m.ts)).toEqual(['2026-12-07T10:01:00Z', '2026-12-07T10:02:00Z'])
  })
})

describe('rows', () => {
  it('groups one sender within seven minutes, and starts a new group on a reply', () => {
    const r = rows([
      msg('bob', 'room:a', '2026-12-07T10:00:00Z'),
      msg('bob', 'room:a', '2026-12-07T10:06:00Z'),
      msg('bob', 'room:a', '2026-12-07T10:14:00Z'),
      msg('ann', 'room:a', '2026-12-07T10:14:30Z'),
      msg('ann', 'room:a', '2026-12-07T10:15:00Z', { reply_to: 1 }),
    ])
    expect(r.map((x) => x.head)).toEqual([true, false, true, true, true])
  })
})

describe('when', () => {
  const now = new Date(2026, 11, 7, 15, 0)
  it('says today, yesterday, a weekday, then a date', () => {
    expect(when(new Date(2026, 11, 7, 9, 5).toISOString(), now)).toMatch(/^Today at /)
    expect(when(new Date(2026, 11, 6, 23, 59).toISOString(), now)).toMatch(/^Yesterday at /)
    expect(when(new Date(2026, 11, 3, 8, 0).toISOString(), now)).toMatch(/^Thursday at /)
    expect(when(new Date(2026, 10, 20, 8, 0).toISOString(), now)).toMatch(/2026/)
  })
})

describe('visible', () => {
  it('shows controls and bidi overrides as escapes, keeps newlines, tabs and emoji joiners', () => {
    expect(visible('a‮b​c\x1b[2J')).toBe('a\\u202eb\\u200bc\\u001b[2J')
    expect(visible('line\n\tnext')).toBe('line\n\tnext')
    const c = String.fromCodePoint
    expect(visible(`a${c(0x061c)}b${c(0x2028)}c${c(0xe0041)}d`)).toBe('a\\u061cb\\u2028c\\ue0041d')
    expect(visible('one\r\ntwo\rthree')).toBe('one\ntwo\nthree')
    expect(visible('👩‍💻')).toBe('👩‍💻')
  })
})
