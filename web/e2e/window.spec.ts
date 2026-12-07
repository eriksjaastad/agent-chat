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
  await expect(page.getByText("Can't reach the chat server: database down. Retrying.")).toBeVisible({ timeout: 10_000 })
})
