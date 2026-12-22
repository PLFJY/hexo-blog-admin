import { expect, test } from '@playwright/test'
import { installEditorApiMocks } from './helpers/editorApiMocks'

test('ordinary users can open settings without requesting the admin user list', async ({ page }) => {
  await installEditorApiMocks(page)
  await page.route('**/api/auth/status', route => route.fulfill({
    json: { authenticated: true, user: { username: 'writer', role: 'user', builtIn: false } },
  }))
  let userRequests = 0
  await page.route('**/api/users', route => {
    userRequests += 1
    return route.fulfill({ status: 403, json: { error: 'FORBIDDEN' } })
  })

  await page.goto('/settings')
  await expect(page.getByRole('textbox', { name: 'Admin background URL' })).toBeVisible()
  await expect(page.getByText('Writing', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled()
  await expect(page.getByText('Account management', { exact: true })).toHaveCount(0)
  expect(userRequests).toBe(0)
})

test('an admin user-list failure stays local and can be retried', async ({ page }) => {
  await installEditorApiMocks(page)
  const admin = { username: 'fixture-admin', role: 'admin', builtIn: true }
  await page.route('**/api/auth/status', route => route.fulfill({
    json: { authenticated: true, user: admin },
  }))
  let fail = true
  await page.route('**/api/users', route => fail
    ? route.fulfill({ status: 500, json: { error: 'INTERNAL_ERROR' } })
    : route.fulfill({ json: { users: [admin] } }))

  await page.goto('/settings')
  await expect(page.getByText('HTTP 500 · INTERNAL_ERROR · /api/users')).toBeVisible()
  const background = page.getByRole('textbox', { name: 'Admin background URL' })
  await expect(background).toBeVisible()
  await background.fill('https://example.test/background.jpg')
  await expect(page.getByText('Writing', { exact: true })).toBeVisible()
  fail = false
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.getByText('fixture-admin', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add account' })).toBeVisible()
  await expect(background).toHaveValue('https://example.test/background.jpg')
})
