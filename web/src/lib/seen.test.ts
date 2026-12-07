import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { firstSeen, loadSeen, saveSeen } from './seen'

beforeEach(() => {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  })
})
afterEach(() => vi.unstubAllGlobals())

it('keeps read marks per identity', () => {
  saveSeen('alice', { 'room:ops': '2026-12-07T10:00:00Z' })
  expect(loadSeen('alice')).toEqual({ 'room:ops': '2026-12-07T10:00:00Z' })
  expect(loadSeen('bob')).toEqual({})
})

it('treats a corrupt entry as nothing read', () => {
  localStorage.setItem('agent-chat-seen:alice', '{not json')
  expect(loadSeen('alice')).toEqual({})
})

it('keeps the later mark when another tab has read further', () => {
  saveSeen('alice', { 'room:ops': '2026-12-07T10:05:00Z' })
  saveSeen('alice', { 'room:ops': '2026-12-07T10:01:00Z', 'room:dev': '2026-12-07T09:00:00Z' })
  expect(loadSeen('alice')).toEqual({ 'room:ops': '2026-12-07T10:05:00Z', 'room:dev': '2026-12-07T09:00:00Z' })
})

it('remembers the first visit, so old history never counts as unread', () => {
  expect(firstSeen('alice', '2026-12-07T09:00:00Z')).toBe('2026-12-07T09:00:00Z')
  expect(firstSeen('alice', '2026-12-08T09:00:00Z')).toBe('2026-12-07T09:00:00Z')
  expect(firstSeen('bob', '')).toBe('') // an empty server: everything later is new
  expect(firstSeen('bob', '2026-12-08T09:00:00Z')).toBe('')
})
