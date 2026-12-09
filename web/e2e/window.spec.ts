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

test('the composer posts as you: Enter sends, Shift+Enter breaks a line, priority sticks to the message', async ({ page, request }) => {
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:compose', body: 'anyone there?' })
  await page.goto('/app/#key=k-alice')
  await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'compose' }).click()
  const box = page.getByRole('textbox', { name: 'Message #compose' })
  await box.fill('first line')
  await box.press('Shift+Enter')
  await box.pressSequentially('second line')
  await box.press('Enter')
  const log = page.getByRole('log', { name: 'Messages in #compose' })
  await expect(log.locator('p', { hasText: 'first line' })).toHaveText('first line\nsecond line')
  await expect(box).toHaveValue('')

  await page.getByRole('combobox', { name: 'Priority' }).click()
  await page.getByRole('option', { name: 'Urgent' }).click()
  await box.fill('fire drill')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(log.getByText('Urgent', { exact: true })).toBeVisible()

  const rows = (await (await request.get('/messages?order=desc&limit=5', { headers: { 'X-API-Key': 'k-alice' } })).json()).messages
  const mine = rows.filter((m: { sender: string }) => m.sender === 'alice' && m.recipient === 'room:compose')
  expect(mine.map((m: { body: string; priority: string }) => [m.body, m.priority]))
    .toEqual([['first line\nsecond line', 'normal'], ['fire drill', 'urgent']])
})

test('a refused post keeps the text and says why', async ({ page, request }) => {
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'alice', body: 'ping' })
  await page.goto('/app/#key=k-alice')
  await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'webshop' }).click()
  await page.route('**/send', (route) => route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"body is too long"}' }))
  const box = page.getByRole('textbox', { name: 'Message webshop' })
  await box.fill('this will bounce')
  await box.press('Enter')
  await expect(page.getByText('Not sent: body is too long')).toBeVisible()
  await expect(box).toHaveValue('this will bounce')
})

test('a reply from the thread panel lands in the thread', async ({ page, request }) => {
  const root = await (await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:replies', body: 'Ship today?' })).json()
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:replies', body: 'thoughts welcome', reply_to: root.id })
  await page.goto('/app/#key=k-alice')
  await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'replies' }).click()
  await page.getByRole('button', { name: '1 reply' }).click()
  const panel = page.getByRole('complementary', { name: 'Thread' })
  await panel.getByRole('textbox', { name: 'Reply in thread' }).fill('Yes, after the soak')
  await panel.getByRole('textbox', { name: 'Reply in thread' }).press('Enter')
  await expect(panel.locator('p', { hasText: 'Yes, after the soak' })).toBeVisible()
  await expect(page.getByRole('button', { name: '2 replies' })).toBeVisible()
})

test('any message can start a thread from its Reply action', async ({ page, request }) => {
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:fresh', body: 'Who owns the rollout?' })
  await page.goto('/app/#key=k-alice')
  await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'fresh' }).click()
  const row = page.getByRole('log', { name: 'Messages in #fresh' }).getByRole('article').filter({ hasText: 'Who owns the rollout?' })
  await row.hover()
  await row.getByRole('button', { name: 'Reply in thread' }).click()
  const panel = page.getByRole('complementary', { name: 'Thread' })
  await panel.getByRole('textbox', { name: 'Reply in thread' }).fill('I do')
  await panel.getByRole('textbox', { name: 'Reply in thread' }).press('Enter')
  await expect(panel.locator('p', { hasText: 'I do' })).toBeVisible()
  await expect(page.getByRole('button', { name: '1 reply' })).toBeVisible()
})

test('the Reply action shows on keyboard focus and on a touch screen', async ({ browser, page, request }) => {
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:reach', body: 'Anyone on call?' })
  await page.goto('/app/#key=k-alice')
  await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'reach' }).click()
  const reply = page.getByRole('article').filter({ hasText: 'Anyone on call?' }).getByRole('button', { name: 'Reply in thread' })
  await page.mouse.move(0, 0)
  await expect(reply).toHaveCSS('opacity', '0')
  await reply.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab') // focus-visible needs a keyboard focus
  await expect(reply).toBeFocused()
  await expect(reply).toHaveCSS('opacity', '1')

  const touch = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 800, height: 700 } })
  await touch.goto('/app/#key=k-alice')
  await touch.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'reach' }).click()
  await expect(touch.getByRole('article').filter({ hasText: 'Anyone on call?' })
    .getByRole('button', { name: 'Reply in thread' })).toHaveCSS('opacity', '1')
  await touch.close()
})

test('the root address opens the window, and an old #key= link still signs in', async ({ page }) => {
  await page.goto('/#key=k-alice')
  await expect(page.getByRole('navigation', { name: 'Conversations' })).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/app/')
  expect(page.url()).not.toContain('k-alice')
})

test('a reply in a direct-message thread shows in the panel', async ({ page, request }) => {
  const root = await (await post(request, 'k-webshop', { sender: 'webshop', recipient: 'alice', body: 'Can you sign off the DM plan?' })).json()
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'alice', body: 'details inside', reply_to: root.id })
  await page.goto('/app/#key=k-alice')
  await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'webshop' }).click()
  await page.getByRole('log', { name: 'Messages in webshop' }).getByRole('button', { name: '1 reply' }).click()
  const panel = page.getByRole('complementary', { name: 'Thread' })
  const box = panel.getByRole('textbox', { name: 'Reply in thread' })
  await box.fill('Signed off')
  await box.press('Enter')
  await expect(panel.locator('p', { hasText: 'Signed off' })).toBeVisible()
  await expect(page.getByRole('log', { name: 'Messages in webshop' }).getByRole('button', { name: '2 replies' })).toBeVisible()
})

test('a reload keeps the conversation you had open', async ({ page, request }) => {
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'alice', body: 'keep me open' })
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:newer', body: 'a newer room' })
  await page.goto('/app/#key=k-alice')
  await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'webshop' }).click()
  await expect(page.getByRole('log', { name: 'Messages in webshop' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('log', { name: 'Messages in webshop' })).toBeVisible()
})

test('a reload keeps the open thread panel, and a root no longer loaded opens nothing', async ({ page, request }) => {
  const root = await (await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:kept', body: 'Keep this thread open' })).json()
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:kept', body: 'still open after reload', reply_to: root.id })
  await page.goto('/app/#key=k-alice')
  await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'kept' }).click()
  await page.getByRole('log', { name: 'Messages in #kept' }).getByRole('button', { name: '1 reply' }).click()
  const panel = page.getByRole('complementary', { name: 'Thread' })
  await expect(panel.locator('p', { hasText: 'still open after reload' })).toBeVisible()
  await page.reload()
  await expect(panel.locator('p', { hasText: 'still open after reload' })).toBeVisible()

  await page.evaluate(() => sessionStorage.setItem('agent-chat-thread:alice', '999999'))
  await page.reload()
  await expect(page.getByRole('log', { name: 'Messages in #kept' })).toBeVisible()
  await expect(panel).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('agent-chat-thread:alice'))).toBeNull()
})

test('a long message is clamped until you ask for the rest', async ({ page, request }) => {
  const long = Array.from({ length: 40 }, (_, i) => `line ${i + 1} of a long paste`).join('\n')
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:paste', body: long })
  await page.goto('/app/#key=k-alice')
  await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'paste' }).click()
  const log = page.getByRole('log', { name: 'Messages in #paste' })
  const body = log.locator('p', { hasText: 'line 1 of a long paste' })
  const clamped = (await body.boundingBox())!.height
  await log.getByRole('button', { name: 'Show more' }).click()
  expect((await body.boundingBox())!.height).toBeGreaterThan(clamped * 3)
  await expect(log.getByRole('button', { name: 'Show less' })).toBeVisible()
})

test('at 800px the stream keeps its width: no rail, and the thread opens over it', async ({ page, request }) => {
  await page.setViewportSize({ width: 800, height: 700 })
  const root = await (await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:narrow', body: 'narrow root' })).json()
  await post(request, 'k-webshop', { sender: 'webshop', recipient: 'room:narrow', body: 'narrow reply', reply_to: root.id })
  await page.goto('/app/#key=k-alice')
  await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'narrow' }).click()
  await expect(page.getByRole('complementary', { name: 'Workspace' })).toBeHidden()
  const log = page.getByRole('log', { name: 'Messages in #narrow' })
  const before = (await log.boundingBox())!.width
  expect(before).toBeGreaterThan(500)
  await log.getByRole('button', { name: '1 reply' }).click()
  await expect(page.getByRole('complementary', { name: 'Thread' })).toBeVisible()
  expect((await log.boundingBox())!.width).toBe(before) // the panel overlays; the stream isn't squeezed
})
