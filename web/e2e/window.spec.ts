import { expect, test } from '@playwright/test'

const post = (request: import('@playwright/test').APIRequestContext, key: string, data: object) =>
  request.post('/send', { headers: { 'X-API-Key': key }, data })

test.beforeAll(async ({ request }) => {
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:deploys', body: 'green' })
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'alice', body: 'review please' })
})

test('sign in, see rooms and DMs, keep the key out of the URL, sign out', async ({ page }) => {
  await page.goto('/app/')
  await page.getByLabel('API key').fill('wrong')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toHaveText('The server does not recognise that key.')

  await page.getByLabel('API key').fill('k-alice')
  await page.getByRole('button', { name: 'Sign in' }).click()
  const nav = page.getByRole('navigation', { name: 'Conversations' })
  await expect(nav.getByRole('button', { name: 'deploys' })).toBeVisible()
  await expect(nav.getByRole('button', { name: 'webshop' })).toBeVisible()
  await expect(nav.getByText('alice', { exact: true })).toBeVisible()
  expect(page.url()).not.toContain('k-alice')

  await page.reload() // the tab keeps its session
  await expect(nav.getByRole('button', { name: 'deploys' })).toBeVisible()

  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByLabel('API key')).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0)
})

test('a #key= link signs in and leaves no key in the address bar', async ({ page }) => {
  await page.goto('/app/#key=k-alice')
  await expect(page.getByRole('navigation', { name: 'Conversations' })).toBeVisible()
  expect(page.url()).toBe(new URL('/app/', page.url()).href)
})

test('a server outage shows a toast instead of failing silently', async ({ page }) => {
  await page.goto('/app/#key=k-alice')
  await expect(page.getByRole('navigation', { name: 'Conversations' })).toBeVisible()
  await page.route('**/messages*', (route) => route.fulfill({ status: 500, body: '{"error":"database down"}' }))
  const outage = page.getByText("Can't reach the chat server: database down. Retrying.")
  await expect(outage).toBeVisible({ timeout: 10_000 })
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(outage).toHaveCount(0) // signing out clears it
})

test('the stream shows a conversation, flags priority, shows hidden characters, and takes new messages live', async ({ page, request }) => {
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:stream', body: 'first\nsecond line' })
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:stream', body: 'disk full', priority: 'urgent' })
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:stream', body: 'spoof ‮ here' })
  await page.goto('/app/#key=k-alice')
  await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'stream' }).click()
  const log = page.getByRole('log', { name: 'Messages in #stream' })
  await expect(log.getByText('second line')).toBeVisible()
  await expect(log.getByText('Urgent', { exact: true })).toBeVisible()
  await expect(log.getByText('spoof \\u202e here')).toBeVisible()

  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:stream', body: 'arrived by polling' })
  await expect(log.getByText('arrived by polling')).toBeVisible({ timeout: 10_000 })
})

test('a DM shows both directions and only its two parties', async ({ page, request }) => {
  await post(request, 'k-alice', { sender: 'alice', recipient: 'webshop', body: 'on it' })
  await page.goto('/app/#key=k-alice')
  await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'webshop' }).click()
  const log = page.getByRole('log', { name: 'Messages in webshop' })
  await expect(log.getByText('review please')).toBeVisible()
  await expect(log.getByText('on it')).toBeVisible()
  await expect(log.getByText('green')).toHaveCount(0) // a room post, not part of this DM
})

test('replies show a count, open a docked thread, and a reply links back to its thread', async ({ page, request }) => {
  const root = await (await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:threads', body: 'Release plan for Friday' })).json()
  const r1 = await (await post(request, 'k-alice', { sender: 'alice', recipient: 'room:threads', body: 'Looks good', reply_to: root.id })).json()
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:threads', body: 'Merged the last fix', reply_to: r1.id })
  await page.goto('/app/#key=k-alice')
  await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'threads' }).click()
  const log = page.getByRole('log', { name: 'Messages in #threads' })
  await log.getByRole('button', { name: '2 replies' }).click()
  const panel = page.getByRole('complementary', { name: 'Thread' })
  await expect(panel.getByText('Merged the last fix')).toBeVisible()
  await expect(panel.locator('p', { hasText: 'Looks good' })).toBeVisible() // the message, not the reply preview
  await panel.getByRole('button', { name: 'Close thread' }).click()
  await expect(panel).toHaveCount(0)
  // a reply to a reply still opens the whole thread
  await log.getByRole('button', { name: /alice\s*Looks good/ }).click()
  await expect(panel.getByText('Release plan for Friday')).toBeVisible()
})

test('unread counts appear for other conversations, clear when opened, and the open one never jumps', async ({ page, request }) => {
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:quiet', body: 'old news' })
  await page.goto('/app/#key=k-alice')
  const nav = page.getByRole('navigation', { name: 'Conversations' })
  await nav.getByRole('button', { name: 'quiet' }).click()
  await expect(page.getByRole('log', { name: 'Messages in #quiet' })).toBeVisible()

  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:busy', body: 'new one' })
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:busy', body: 'and another' })
  const busy = nav.getByRole('button', { name: /busy/ })
  await expect(busy).toContainText('2', { timeout: 10_000 })
  await expect(page.getByRole('log', { name: 'Messages in #quiet' })).toBeVisible() // still where you were

  await busy.click()
  await expect(busy).not.toContainText('unread')
  await page.reload() // read marks survive a reload
  await expect(nav.getByRole('button', { name: /busy/ })).not.toContainText('unread')
})
