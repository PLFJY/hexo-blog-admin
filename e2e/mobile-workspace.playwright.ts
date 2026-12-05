import { expect, test, type Page } from '@playwright/test'

const setupStatus = {
  configured: true,
  missing: [],
  config: {
    GITHUB_BRANCH: 'main',
    POSTS_DIR: 'source/_posts',
    ADMIN_INDEX_PATH: 'source/_data/admin-index.json',
    POST_ASSET_DIR: 'source/images',
    POST_ASSET_MARKDOWN_PREFIX: '/images',
    POST_ASSET_NAMING: 'uuid',
  },
}

async function installEditorApiMocks(page: Page, markdown = '# Mobile writing workspace\n\nA line to edit.\n') {
  await page.addInitScript(() => localStorage.setItem('language', 'en'))
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace(/^\/api/, '')
    let body: unknown = {}
    if (path === '/setup/status') body = setupStatus
    else if (path === '/auth/status') body = { authenticated: true }
    else if (path === '/settings/ui') body = { backgroundUrl: '', assetPublicUrlDebug: false }
    else if (path === '/config/public') body = setupStatus.config
    else if (path === '/drafts') body = { drafts: [] }
    else if (path === '/posts/tree') body = { posts: [], tree: [] }
    else if (path.startsWith('/drafts/')) body = {
      id: decodeURIComponent(path.split('/').at(-1) ?? ''),
      relativeId: 'notes/mobile-editor',
      title: 'Mobile writing workspace',
      markdown,
      updatedAt: '2026-01-01T00:00:00.000Z',
    }
    else if (path.startsWith('/assets')) body = { manifest: { assets: [] } }
    else if (path.startsWith('/posts/assets')) body = { relativeId: 'notes/mobile-editor', assets: [] }
    else if (path.startsWith('/posts/content')) body = {
      post: { relativeId: 'notes/mobile-editor', title: 'Mobile writing workspace', path: 'source/_posts/mobile-editor.md' },
      markdown,
      sha: 'mock-sha',
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function clickFormattingCommand(page: Page, label: string) {
  const button = page.getByRole('button', { name: label, exact: true })
  if (await button.isVisible().catch(() => false)) {
    await button.click()
    return
  }
  await page.getByRole('button', { name: 'More formatting commands' }).click()
  await page.getByRole('menuitem', { name: label, exact: true }).click()
}

test('mobile article workspace keeps its editor and exposes the primary actions at common widths', async ({ page }) => {
  await installEditorApiMocks(page)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/drafts/edit?draftId=fixture-draft')
  const editor = page.locator('.cm-editor')
  await expect(editor).toBeVisible()
  const initialDomId = await editor.evaluate((node) => {
    const id = crypto.randomUUID()
    node.setAttribute('data-regression-id', id)
    return id
  })
  await expect(page.getByRole('button', { name: 'More actions' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save to cloud drafts' })).toBeVisible()

  for (const viewport of [
    { width: 320, height: 568 },
    { width: 375, height: 667 },
    { width: 390, height: 844 },
    { width: 430, height: 932 },
    { width: 768, height: 1024 },
    { width: 1024, height: 768 },
    { width: 1440, height: 1000 },
  ]) {
    await page.setViewportSize(viewport)
    await expect.poll(() => editor.getAttribute('data-regression-id')).toBe(initialDomId)
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    const toolbar = page.getByRole('toolbar', { name: 'Markdown formatting toolbar' })
    await expect(toolbar).toBeVisible()
    if (viewport.width <= 720) {
      await expect.poll(() => toolbar.evaluate((node) => getComputedStyle(node).position)).toBe('absolute')
      await expect(page.locator('.cm-lineNumbers')).toHaveCount(0)
    } else if (viewport.width >= 1200) {
      await expect.poll(() => page.locator('.cm-lineNumbers').count()).toBeGreaterThan(0)
    }
  }

  await page.setViewportSize({ width: 320, height: 568 })
  await page.getByRole('button', { name: 'More actions' }).click()
  await expect(page.getByRole('menuitem', { name: 'Publish draft' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Delete draft' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'More actions' })).toBeVisible()
})

test('source workspace uses the same responsive toolbar and hides global navigation on phones', async ({ page }) => {
  await installEditorApiMocks(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/posts/edit?relativeId=notes/mobile-editor')
  await expect(page.locator('.cm-editor')).toBeVisible()
  await expect(page.getByRole('toolbar', { name: 'Markdown formatting toolbar' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'More actions' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save to cloud drafts' })).toBeVisible()
  await expect(page.locator('header h1')).toHaveCount(0)
  await expect(page.locator('.cm-lineNumbers')).toHaveCount(0)
})

test('mobile toolbar inserts structured headings, safe links, tables, and code fences', async ({ page }) => {
  await installEditorApiMocks(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/drafts/edit?draftId=fixture-draft')
  await expect(page.locator('.cm-editor')).toBeVisible()
  await page.getByRole('button', { name: 'Editor mode' }).click()
  await page.getByRole('menuitem', { name: 'Source' }).click()

  const content = page.locator('.cm-content')
  const selectAll = process.platform === 'darwin' ? 'Meta+A' : 'Control+A'
  await content.click()
  await page.keyboard.press(selectAll)
  await page.keyboard.type('Planning')
  await page.keyboard.press(selectAll)
  await page.getByRole('button', { name: 'Heading', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('select').selectOption('2')
  await dialog.getByRole('button', { name: 'Insert' }).click()
  await expect(content).toContainText('## Planning')

  await page.keyboard.press(selectAll)
  await page.keyboard.type('Documentation')
  await page.keyboard.press(selectAll)
  await clickFormattingCommand(page, 'Link')
  const linkDialog = page.getByRole('dialog')
  await linkDialog.getByLabel('URL').fill('javascript:alert(1)')
  await expect(linkDialog.getByRole('button', { name: 'Insert' })).toBeDisabled()
  await linkDialog.getByLabel('URL').fill('../guide/')
  await linkDialog.getByRole('button', { name: 'Insert' }).click()
  await expect(content).toContainText('[Documentation](../guide/)')

  await page.keyboard.press(selectAll)
  await page.keyboard.type('table placeholder')
  await page.keyboard.press(selectAll)
  await page.getByRole('button', { name: 'More formatting commands' }).click()
  await page.getByRole('menuitem', { name: 'Table' }).click()
  const tableDialog = page.getByRole('dialog')
  const counts = tableDialog.getByRole('spinbutton')
  await counts.nth(0).fill('2')
  await counts.nth(1).fill('4')
  await tableDialog.getByRole('button', { name: 'Insert' }).click()
  await expect(content).toContainText('Column 4')
  await expect(content).toContainText('| --- | --- | --- | --- |')

  await page.keyboard.press(selectAll)
  await page.keyboard.type('const answer = 42')
  await page.keyboard.press(selectAll)
  await page.getByRole('button', { name: 'More formatting commands' }).click()
  await page.getByRole('menuitem', { name: 'Code block' }).click()
  const codeDialog = page.getByRole('dialog')
  await codeDialog.locator('select').selectOption('typescript')
  await codeDialog.getByRole('button', { name: 'Insert' }).click()
  await expect(content).toContainText('```typescript')
  await expect(content).toContainText('const answer = 42')
})

test('mobile live editor handles 5,000 lines without blocking input or losing distant HTML blocks', async ({ page }) => {
  const markdown = Array.from({ length: 5000 }, (_, index) => {
    if (index === 1000 || index === 2500 || index === 4000) return `<div class="perf-block">Block ${index}\n\nStill editable</div>`
    return `Performance paragraph ${index + 1} with enough text to exercise incremental Markdown parsing.`
  }).join('\n') + '\n\n<div class="perf-final">\n<p>Last block remains rendered</p>\n</div>\n'
  await installEditorApiMocks(page, markdown)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/drafts/edit?draftId=fixture-draft')
  const editor = page.locator('.cm-editor')
  const content = page.locator('.cm-content')
  await expect(editor).toBeVisible()
  await content.click()
  await page.keyboard.press('Meta+End')
  await page.evaluate(() => {
    const contentNode = document.querySelector('.cm-content')!
    const target = window as Window & { __editorInputFrameTime?: number | null }
    target.__editorInputFrameTime = null
    const measure = (event: Event) => {
      if ((event as KeyboardEvent).key !== 'x') return
      const start = performance.now()
      requestAnimationFrame(() => { target.__editorInputFrameTime = performance.now() - start })
      contentNode.removeEventListener('keydown', measure)
    }
    contentNode.addEventListener('keydown', measure)
  })
  await page.keyboard.press('x')
  await expect.poll(() => page.evaluate(() => (window as Window & { __editorInputFrameTime?: number | null }).__editorInputFrameTime)).not.toBeNull()
  const inputFrameTime = await page.evaluate(() => (window as Window & { __editorInputFrameTime?: number | null }).__editorInputFrameTime ?? Infinity)
  expect(inputFrameTime).toBeLessThan(500)

  await page.keyboard.press('Meta+Home')
  await page.locator('.cm-scroller').evaluate((scroller) => { scroller.scrollTop = scroller.scrollHeight })
  await expect(page.locator('.cm-hexo-html-block-preview').last()).toBeVisible()
  await expect(page.locator('.cm-hexo-html-block-preview').last()).toContainText('Last block remains rendered')
})
