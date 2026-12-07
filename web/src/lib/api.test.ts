import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, forgetKey, recentMessages, storedKey, takeKeyFromHash, whoami } from './api'

// Just enough of the browser for api.ts: sessionStorage, the address bar and fetch.
function browser(url: string) {
  const store = new Map<string, string>()
  const loc = new URL(url)
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  })
  vi.stubGlobal('location', loc)
  vi.stubGlobal('history', {
    replaceState: (_s: unknown, _t: string, next: string) => {
      const u = new URL(next, loc)
      loc.hash = u.hash
      loc.search = u.search
    },
  })
  return { store, loc }
}

const reply = (status: number, body: string) =>
  vi.fn(async (_path: string, _init?: RequestInit) => new Response(body, { status }))

beforeEach(() => browser('http://chat.test/app/'))
afterEach(() => vi.unstubAllGlobals())

describe('takeKeyFromHash', () => {
  it('stores a #key= and wipes it from the address bar, keeping the path and query', () => {
    const { loc } = browser('http://chat.test/app/?room=ops#key=k-secret')
    takeKeyFromHash()
    expect(storedKey()).toBe('k-secret')
    expect(loc.href).toBe('http://chat.test/app/?room=ops')
    expect(loc.href).not.toContain('k-secret')
  })

  it('leaves the address bar and storage alone with no key in the hash', () => {
    const { loc } = browser('http://chat.test/app/#other=1')
    takeKeyFromHash()
    expect(storedKey()).toBeNull()
    expect(loc.hash).toBe('#other=1')
  })
})

describe('requests', () => {
  it('send the key as X-API-Key and never in the URL', async () => {
    const fetch = reply(200, '{"identity":"alice"}')
    vi.stubGlobal('fetch', fetch)
    expect(await whoami('k-alice')).toBe('alice')
    const [path, init] = fetch.mock.calls[0]
    expect(path).toBe('/whoami')
    expect(path).not.toContain('k-alice')
    expect(new Headers(init?.headers).get('X-API-Key')).toBe('k-alice')
  })

  it('turn a refusal into an ApiError with the status and the server reason', async () => {
    vi.stubGlobal('fetch', reply(401, '{"error":"unauthorized"}'))
    const err = await whoami('k-bad').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 401, message: 'unauthorized' })
  })

  it('name the HTTP status when an error body is not JSON', async () => {
    vi.stubGlobal('fetch', reply(502, '<html>Bad Gateway</html>'))
    await expect(recentMessages('k')).rejects.toMatchObject({ status: 502, message: 'HTTP 502' })
  })

  it('ask for the newest rows', async () => {
    const fetch = reply(200, '{"messages":[]}')
    vi.stubGlobal('fetch', fetch)
    await recentMessages('k', 7)
    expect(fetch.mock.calls[0][0]).toBe('/messages?order=desc&limit=7')
  })
})

it('forgetKey removes the stored key', () => {
  sessionStorage.setItem('agent-chat-key', 'k')
  forgetKey()
  expect(storedKey()).toBeNull()
})
