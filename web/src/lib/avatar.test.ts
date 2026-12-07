import { describe, expect, it } from 'vitest'
import { avatarColour, initials } from './avatar'

describe('avatar', () => {
  it('gives an address the same colour every time, ignoring case', () => {
    expect(avatarColour('webshop')).toBe(avatarColour('WebShop'))
    expect(avatarColour('webshop')).toMatch(/^var\(--avatar-[0-7]\)$/)
  })

  it('takes initials from the identity part of an address', () => {
    expect(initials('web-shop@mini+codex')).toBe('WS')
    expect(initials('alice@laptop')).toBe('A')
    expect(initials('room:ops')).toBe('O')
  })
})
