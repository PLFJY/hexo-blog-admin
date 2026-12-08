import { expect, test } from '@playwright/test'
import { installEditorApiMocks } from './helpers/editorApiMocks'
import { installManagementMocks } from './helpers/managementApiMocks'

test('login starts work, recent drafts open directly, and language and theme controls work', async ({ page }) => {
  await installManagementMocks(page)
  let authenticated = false
  await page.route('**/api/auth/status', route => route.fulfill({ json: { authenticated, user: { username: 'admin', role: 'admin' } } }))
  await page.route('**/api/auth/login', async route => { authenticated = true; await route.fulfill({ json: { authenticated } }) })
  await page.goto('/login')
  await page.getByRole('textbox', { name: 'Username', exact: true }).fill('admin')
  await page.getByLabel('Password', { exact: true }).fill('mock-password')
  await page.getByLabel('Password', { exact: true }).press('Enter')
  await expect(page.locator('main').getByText('Dashboard', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Language', exact: true }).click()
  await page.getByRole('menuitem', { name: '中文', exact: true }).click()
  await expect(page.locator('main').getByText('仪表盘', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '语言', exact: true }).click()
  await page.getByRole('menuitem', { name: 'English', exact: true }).click()
  await page.getByRole('button', { name: /Use system theme:/ }).click()
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light')
  await page.getByRole('link', { name: /Draft Alpha.*notes\/draft-alpha/ }).click()
  await expect(page.locator('.cm-editor')).toBeVisible()
})

for (const derived of [false, true]) {
  test(`${derived ? 'derived' : 'new'} draft publication recovers from failure with one meaningful confirmation`, async ({ page }) => {
    const markdown = '---\ntitle: Publishing 中文\npublished: true\n---\n\n# Body\n'
    await installEditorApiMocks(page, markdown)
    const draft = { id: 'publish-draft', generationId: 'publish-generation', revision: 3, relativeId: 'notes/publishing', title: 'Publishing 中文', markdown, updatedAt: '2026-12-06T00:00:00Z', ...(derived ? { sourceRelativeId: 'notes/publishing', sourceRevision: 'source-blob' } : {}) }
    await page.route('**/api/drafts/publish-draft', route => route.fulfill({ json: draft }))
    const requests: Array<Record<string, unknown>> = []
    await page.route('**/api/drafts/publish', async route => {
      requests.push(route.request().postDataJSON())
      await route.fulfill({ status: requests.length === 1 ? 503 : 200, json: requests.length === 1 ? { error: 'Publish temporarily unavailable' } : { commitSha: 'published-commit', relativeId: draft.relativeId } })
    })
    await page.goto('/drafts/edit?draftId=publish-draft')
    await expect(page.locator('.cm-editor')).toBeVisible()
    await page.getByRole('button', { name: 'Publish draft', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('source/_posts/notes/publishing.md')
    await expect(dialog).not.toContainText(/Generation|Fingerprint|Revision|lease/i)
    await dialog.getByRole('button', { name: 'Publish draft', exact: true }).click()
    await expect(page.getByTestId('article-markdown-workspace').getByText('The publish result could not be confirmed. Keep this page open and retry publish to check it safely.')).toBeVisible()
    await expect(page.locator('.cm-content')).toContainText('Publishing 中文')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByRole('button', { name: 'Retry publish', exact: true }).click()
    await dialog.getByRole('button', { name: 'Publish draft', exact: true }).click()
    await expect(page).toHaveURL(/\/drafts$/)
    expect(requests).toHaveLength(2)
    expect(requests[0]).toMatchObject({ expectedRevision: 3, expectedGenerationId: 'publish-generation' })
    expect(requests[1].operationId).toBe(requests[0].operationId)
  })
}

test('consecutive direct publication uses the new blob and failure preserves the current document', async ({ page }) => {
  await installEditorApiMocks(page, '# Formal 中文\n\nBody\n')
  const requests: Array<Record<string, string>> = []
  await page.route('**/api/posts/publish', async route => {
    const request = route.request().postDataJSON()
    requests.push(request)
    const failed = requests.length === 2
    await route.fulfill({ status: failed ? 400 : 200, json: failed ? { message: 'Publish denied for this branch' } : { commitSha: `commit-${requests.length}`, markdownSha: `blob-${requests.length}`, markdown: request.markdown, relativeId: 'notes/mobile-editor' } })
  })
  await page.goto('/posts/edit?relativeId=notes/mobile-editor')
  await expect(page.locator('.cm-editor')).toBeVisible()
  for (let i = 0; i < 3; i++) {
    await page.locator('.cm-content').click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type(` Edit ${i}`)
    await page.getByRole('button', { name: 'Publish directly', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('source/_posts/notes/mobile-editor.md')
    await dialog.getByRole('button', { name: 'Confirm publish' }).click()
    await expect.poll(() => requests.length).toBe(i + 1)
    await expect(dialog).toBeHidden()
    await expect(page.locator('.cm-content')).toContainText(`Edit ${i}`)
    if (i === 1) await expect(page.getByText('Publish denied for this branch', { exact: true })).toBeVisible()
  }
  expect(requests.map(request => request.expectedSha)).toEqual(['mock-sha', 'blob-1', 'blob-1'])
})
