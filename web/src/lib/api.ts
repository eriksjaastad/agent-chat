// The key lives in sessionStorage for this tab only, and goes out as the X-API-Key header, never in a URL.
const KEY = 'agent-chat-key'

export type Message = {
  id: number
  sender: string
  recipient: string | null
  body: string
  priority: string
  reply_to: number | null
  ts: string
}

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const storedKey = () => sessionStorage.getItem(KEY)
export const storeKey = (key: string) => sessionStorage.setItem(KEY, key)
export const forgetKey = () => sessionStorage.removeItem(KEY)

/** A key handed over as #key=... (the old page's form): keep it, then wipe it from the address bar. */
export function takeKeyFromHash(): void {
  const key = new URLSearchParams(location.hash.slice(1)).get('key')
  if (!key) return
  storeKey(key)
  history.replaceState(null, '', location.pathname + location.search)
}

async function get<T>(path: string, key: string): Promise<T> {
  const res = await fetch(path, { headers: { 'X-API-Key': key } })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, data.error ?? `HTTP ${res.status}`)
  return data as T
}

export const whoami = (key: string) => get<{ identity: string }>('/whoami', key).then((d) => d.identity)

/** The newest `limit` messages, oldest first. */
export const recentMessages = (key: string, limit = 500) =>
  get<{ messages: Message[] }>(`/messages?order=desc&limit=${limit}`, key).then((d) => d.messages)

export type Draft = { sender: string; to: string; body: string; priority: string; reply_to?: number }

/** Post as the key's identity; the server checks the sender against the key and refuses (with a reason) otherwise. */
export async function sendMessage(key: string, draft: Draft): Promise<Message> {
  const res = await fetch('/send', {
    method: 'POST',
    headers: { 'X-API-Key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify(draft),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, data.error ?? `HTTP ${res.status}`)
  return data as Message
}
