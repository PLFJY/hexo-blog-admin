import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { installEditorApiMocks } from './helpers/editorApiMocks'

test('auth expiry offers recovery export when local snapshot storage fails', async ({ page }, testInfo) => {
  const initialMarkdown = '# Auth recovery\n\n'
  await page.addInitScript(() => {
    const originalSetItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('editor-snapshot:')) throw new DOMException('storage blocked', 'QuotaExceededError')
      return originalSetItem.call(this, key, value)
    }
  })
  await installEditorApiMocks(page, initialMarkdown)
  await page.route('**/api/drafts/fixture-draft', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'fixture-draft',
          relativeId: 'notes/mobile-editor',
          title: 'Auth recovery',
          markdown: initialMarkdown,
          updatedAt: '2026-01-01T00:00:00.000Z',
          revision: 1,
        }),
      })
      return
    }
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ message: 'Sign in again' }) })
  })

  await page.goto('/drafts/edit?draftId=fixture-draft')
  const editor = page.locator('.cm-content')
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('content held in memory')

  await expect(page.getByRole('alert')).toContainText('The browser could not save a local recovery copy')
  const exportButton = page.getByRole('button', { name: 'Download recovery Markdown' })
  await expect(exportButton).toBeVisible()
  await expect(page.locator('.cm-editor')).toHaveCount(0)

  const downloadPromise = page.waitForEvent('download')
  await exportButton.click()
  const download = await downloadPromise
  const path = testInfo.outputPath('auth-recovery.md')
  await download.saveAs(path)
  expect(await readFile(path, 'utf8')).toContain('content held in memory')
  await expect(page.getByRole('link', { name: 'Continue to sign in' })).toHaveAttribute('href', '/login')
})
