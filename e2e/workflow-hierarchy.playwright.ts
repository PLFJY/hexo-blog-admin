import { expect, test } from '@playwright/test'
import { index, installManagementMocks } from './helpers/managementApiMocks'
import { fixtureSourceAssets, fixtureTempAssets, installEditorApiMocks } from './helpers/editorApiMocks'

const markdown = `---
# preserve this comment
title: 中文 Workflow
date: 2026-12-06 12:30:00 +08:00
tags: [writing]
categories: [Notes]
custom: { nested: true }
published: false
---

# Writing

![image](${fixtureSourceAssets[0].markdownPath})

Body
`

test('post titles, nested folders and list context support keyboard navigation', async ({ page }) => {
  await installManagementMocks(page)
  const posts = Array.from({ length: 24 }, (_, i) => ({ ...index.posts[0], relativeId: `notes/deep/post-${i}`, title: `中文 English 很长的文章标题 ${i} ${'long-title-'.repeat(5)}` }))
  const tree = [{ id: 'notes', type: 'folder', name: 'notes', children: [{ id: 'deep', type: 'folder', name: 'deep', children: posts.map(post => ({ id: post.relativeId, type: 'post', name: post.title, postRef: post.relativeId })) }] }]
  await page.route('**/api/posts/tree', route => route.fulfill({ json: { ...index, posts, tree } }))
  await page.route('**/api/posts/content?**', route => route.fulfill({ json: { post: posts.find(post => post.relativeId === new URL(route.request().url()).searchParams.get('relativeId')), markdown, sha: 'mock-sha' } }))
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('/posts')
  const folder = page.getByRole('button', { name: 'deep', exact: true })
  await folder.focus()
  await page.keyboard.press('Enter')
  await expect(folder).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Space')
  await expect(folder).toHaveAttribute('aria-expanded', 'true')
  const search = page.getByRole('textbox', { name: 'Search title, post ID, or path' })
  await search.fill('English')
  await page.getByLabel('Front Matter status').selectOption('published')
  await page.getByLabel('Sort by', { exact: true }).selectOption('title')
  const title = page.getByRole('button', { name: posts[8].title, exact: true })
  await title.scrollIntoViewIfNeeded()
  const scrollTop = await page.locator('main').evaluate(node => node.scrollTop)
  expect(scrollTop).toBeGreaterThan(100)
  await title.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.cm-editor')).toBeVisible()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(search).toHaveValue('English')
  await expect(page.getByLabel('Front Matter status')).toHaveValue('published')
  await expect(page.getByLabel('Sort by', { exact: true })).toHaveValue('title')
  await expect.poll(() => page.locator('main').evaluate(node => node.scrollTop)).toBe(scrollTop)
  await expect(folder).toHaveAttribute('aria-expanded', 'true')

  await page.getByRole('button', { name: 'notes', exact: true }).click()
  await page.getByRole('button', { name: 'Refresh index' }).click()
  await expect(page.getByRole('button', { name: 'notes', exact: true })).toHaveAttribute('aria-expanded', 'false')
})

test('draft search survives editing and creating a draft remains the primary action', async ({ page }) => {
  await installManagementMocks(page)
  await page.goto('/drafts')
  const search = page.getByRole('textbox', { name: 'Search title or post ID' })
  await search.fill('Draft Alpha')
  await page.getByRole('button', { name: /Draft Alpha.*notes\/draft-alpha/ }).click()
  await expect(page.locator('.cm-editor')).toBeVisible()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(search).toHaveValue('Draft Alpha')
  await expect(page.getByText('Draft Beta', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'New draft', exact: true })).toBeVisible()
})

test('inline panels toggle independently and preserve unapplied properties and editor undo', async ({ page }) => {
  await installEditorApiMocks(page, markdown, { withAssets: true })
  await page.setViewportSize({ width: 1920, height: 960 })
  await page.goto('/posts/edit?relativeId=notes/mobile-editor')
  await page.getByRole('tab', { name: 'Source', exact: true }).click()
  const images = page.getByRole('button', { name: 'Images', exact: true })
  const properties = page.getByRole('button', { name: 'Properties', exact: true })
  await images.click()
  await expect(images).toHaveAttribute('aria-pressed', 'true')
  await expect(properties).toHaveAttribute('aria-expanded', 'false')
  await images.click()
  await expect(page.getByTestId('article-inline-drawer')).toHaveCount(0)
  await properties.click()
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Unapplied 中文 title')
  await expect(page.getByRole('status')).toContainText('Property changes have not been applied')
  await images.click()
  await expect(images).toHaveAttribute('aria-expanded', 'true')
  await expect(properties).toHaveAttribute('aria-pressed', 'false')
  await properties.click()
  await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Unapplied 中文 title')
  await properties.click()
  await properties.click()
  await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Unapplied 中文 title')
  await page.getByRole('button', { name: 'Apply changes' }).click()
  await expect(page.locator('.cm-content')).toContainText('Unapplied 中文 title')
  await expect(page.getByText('Property changes have not been applied to the document.', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Front matter changed while you were editing. Reload the properties before continuing.', { exact: true })).toHaveCount(0)
  await expect(page.locator('.cm-content')).toContainText('# preserve this comment')
  await expect(page.locator('.cm-content')).toContainText('custom: { nested: true }')

  await properties.click()
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('.cm-content')).toContainText('title: 中文 Workflow')
  await properties.click()
  await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('中文 Workflow')
})

test('source rename commits once from its dialog and clipboard failure is recoverable', async ({ page }) => {
  await installEditorApiMocks(page, markdown, { withAssets: true })
  await page.setViewportSize({ width: 1920, height: 960 })
  const requests: Array<Record<string, string>> = []
  await page.route('**/api/posts/asset/rename', async route => {
    const request = route.request().postDataJSON()
    requests.push(request)
    await route.fulfill({ json: { commitSha: 'renamed-commit', markdownSha: 'renamed-blob', markdown: request.markdown.replace(fixtureSourceAssets[0].markdownPath, '/images/renamed.svg'), asset: { ...fixtureSourceAssets[0], filename: request.filename, markdownPath: '/images/renamed.svg', repoPath: 'source/images/renamed.svg' } } })
  })
  await page.goto('/posts/edit?relativeId=notes/mobile-editor')
  await page.getByRole('button', { name: 'Images', exact: true }).click()
  const row = page.getByTestId('markdown-asset-item').filter({ hasText: fixtureSourceAssets[0].filename })
  await row.getByRole('button', { name: /More actions/ }).click()
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('commit immediately to GitHub')
  await dialog.getByRole('textbox', { name: 'Filename' }).fill('renamed.svg')
  await expect(dialog.getByRole('button', { name: 'Rename source image' })).toBeEnabled()

  await dialog.getByRole('button', { name: 'Rename source image' }).click()
  await expect.poll(() => requests.length).toBe(1)
  expect(requests[0]).toMatchObject({ expectedSha: 'mock-sha', expectedAssetSha: 'source-image-sha', filename: 'renamed.svg', repoPath: fixtureSourceAssets[0].repoPath })
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('renamed.svg', { exact: true })).toBeVisible()
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('denied')) } }))
  await page.getByTestId('markdown-asset-item').filter({ hasText: 'renamed.svg' }).getByRole('button', { name: /More actions/ }).click()
  await page.getByRole('menuitem', { name: 'Copy', exact: true }).click()
  await expect(page.getByText('Could not copy the path. Check browser clipboard permissions and try again.')).toBeVisible()
})

test('empty post lists keep refresh available and failed refresh preserves the current filter', async ({ page }) => {
  await installManagementMocks(page)
  let empty = true
  let fail = false
  await page.route('**/api/posts/tree', route => route.fulfill({ status: fail ? 503 : 200, json: fail ? { error: 'Offline test' } : empty ? { ...index, posts: [], tree: [] } : index }))
  await page.goto('/posts')
  await expect(page.getByRole('button', { name: 'Refresh index' })).toBeVisible()
  empty = false
  await page.getByRole('button', { name: 'Refresh index' }).click()
  const search = page.getByRole('textbox', { name: 'Search title, post ID, or path' })
  await search.fill('no-match')
  await expect(page.getByText('No posts match these filters.')).toBeVisible()
  fail = true
  await page.getByRole('button', { name: 'Refresh index' }).click()
  await expect(search).toHaveValue('no-match')
  await expect(page.getByRole('button', { name: 'Refresh index' })).toBeEnabled()
})

for (const kind of ['panel', 'file'] as const) {
  test(`configuration ${kind} protects unsaved edits and edits during saving`, async ({ page }) => {
    await installManagementMocks(page)
    let releaseSave: (() => void) | undefined
    const saved = new Promise<void>(resolve => { releaseSave = resolve })
    const requests: Array<Record<string, unknown>> = []
    await page.route(`**/api/customize/${kind}**`, async route => {
      if (route.request().method() === 'PUT') {
        requests.push(route.request().postDataJSON())
        await saved
        await route.fulfill({ json: { commitSha: 'saved-config', sha: 'next-sha', fileShas: { 'site-config': 'next-sha' } } })
      } else await route.fulfill({ json: kind === 'panel' ? {
        panel: { id: 'site-basic', adapterId: 'common', title: 'Site basics', description: 'Site settings', fileIds: ['site-config'], group: 'basic' },
        data: { title: 'Existing site', subtitle: '', description: '', author: 'Writer', language: 'zh-CN', timezone: 'Asia/Shanghai', url: 'https://example.test' },
        fileShas: { 'site-config': 'sha-config' },
      } : { file: { id: 'site-config', adapterId: 'common', label: 'Raw config', path: '_config.yml' }, content: 'title: Existing site', sha: 'sha-config', exists: true } })
    })
    await page.goto(kind === 'panel' ? '/customize/panel/site-basic' : '/customize/file/site-config')
    const edit = async (value: string) => {
      if (kind === 'panel') await page.getByRole('textbox', { name: 'Site title', exact: true }).fill(value)
      else { await page.locator('.cm-content').click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(`title: ${value}`) }
    }
    await edit('Submitted title')
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Unsaved configuration changes will be lost.')
    await dialog.getByRole('button', { name: 'Keep editing' }).click()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(() => requests.length).toBe(1)
    await edit('Newer title')
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(dialog.getByRole('button', { name: 'Discard changes and leave' })).toBeDisabled()
    releaseSave!()
    await expect(dialog.getByRole('button', { name: 'Discard changes and leave' })).toBeEnabled()
    await dialog.getByRole('button', { name: 'Keep editing' }).click()
    if (kind === 'panel') await expect(page.getByRole('textbox', { name: 'Site title', exact: true })).toHaveValue('Newer title')
    else await expect(page.locator('.cm-content')).toContainText('Newer title')
    await expect(page.getByRole('status')).toContainText('New edits were made during saving')
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await dialog.getByRole('button', { name: 'Discard changes and leave' }).click()
    await expect(page).toHaveURL(/hexo-settings/)
  })
}


test('batch status progress identifies only the requested operation', async ({ page }) => {
  await installManagementMocks(page)
  let release: (() => void) | undefined
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/posts/batch', async route => {
    const request = route.request().postDataJSON()
    await pending
    await route.fulfill({ json: { ...request, commitSha: 'batch-status' } })
  })
  await page.goto('/posts')
  await page.getByRole('checkbox', { name: 'Select all posts' }).check()
  const publish = page.getByRole('button', { name: 'Publish selected', exact: true })
  const unpublish = page.getByRole('button', { name: 'Hide selected', exact: true })
  await publish.click()
  await page.getByRole('dialog').getByRole('button').last().click()
  await expect(publish).toBeDisabled()
  await expect(publish.getByRole('progressbar')).toHaveCount(1)
  await expect(unpublish.getByRole('progressbar')).toHaveCount(0)
  release!()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test.describe('touch writing workflow', () => {
  test.use({ hasTouch: true })
  test('upload failure can be retried and inserted images return to writing', async ({ page }) => {
    await installEditorApiMocks(page, markdown, { withAssets: true })
    let fail = true
    const asset = { ...fixtureTempAssets[0], filename: 'uploaded.png', markdownPath: '/draft-assets/uploaded.png' }
    await page.route('**/api/assets', async route => {
      if (route.request().method() !== 'POST') { await route.fallback(); return }
      await route.fulfill({ status: fail ? 503 : 200, json: fail ? { message: 'upload unavailable' } : { asset, manifest: { draftId: 'fixture-draft', assets: [asset] } } })
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/drafts/edit?draftId=fixture-draft')
    await page.getByRole('button', { name: 'Editor mode' }).click()
    await page.getByRole('menuitem', { name: 'Source', exact: true }).click()
    await page.locator('.cm-content').click()
    await page.keyboard.press('ControlOrMeta+End')
    const images = page.getByRole('button', { name: 'Images', exact: true })
    const box = await images.boundingBox()
    await page.touchscreen.tap(box!.x + box!.width / 2, box!.y + box!.height / 2)
    await expect(page.getByRole('button', { name: 'Upload image', exact: true })).toBeVisible()
    const file = { name: 'uploaded.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') }
    await page.locator('input[type=file]').setInputFiles(file)
    await expect(page.getByTestId('markdown-asset-panel')).toContainText('upload unavailable')
    fail = false
    await page.locator('input[type=file]').setInputFiles(file)
    await expect(page.locator('.cm-content')).toContainText('![uploaded.png](/draft-assets/uploaded.png)')

    // Successful insertion closes the overlay and restores the editor selection.
    await expect(page.getByTestId('markdown-asset-panel')).toBeHidden()
    await expect(page.locator('.cm-content')).toBeFocused()
    await page.keyboard.type(' Continue writing')
    await expect(page.locator('.cm-content')).toContainText('![uploaded.png](/draft-assets/uploaded.png) Continue writing')
  })
})
