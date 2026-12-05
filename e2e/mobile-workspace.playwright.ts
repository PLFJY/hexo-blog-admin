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

const fixtureTempAssets = [{
  key: 'temp-asset-1',
  draftId: 'fixture-draft',
  relativeId: 'notes/mobile-editor',
  filename: 'browser-support-and-a-very-long-name-浏览器支持说明.png',
  contentType: 'image/png',
  size: 286720,
  createdAt: '2026-01-01T00:00:00.000Z',
  markdownPath: '/draft-assets/browser-support-and-a-very-long-name-浏览器支持说明.png',
  finalRepoPath: 'source/images/browser-support.png',
  publicUrl: 'https://assets.example.test/browser-support.png',
}]

const fixtureSourceAssets = [{
  kind: 'source' as const,
  filename: 'natsumi-browser-远程资源-very-long-descriptive-image-name.svg',
  repoPath: 'source/images/fixtures/natsumi-browser-远程资源-very-long-descriptive-image-name.svg',
  markdownPath: '/images/fixtures/natsumi-browser-远程资源-very-long-descriptive-image-name.svg',
  size: 143360,
  publicUrl: 'https://assets.example.test/natsumi.svg',
}]

async function installEditorApiMocks(page: Page, markdown = '# Mobile writing workspace\n\nA line to edit.\n', options: { withAssets?: boolean; draftRelativeId?: string } = {}) {
  await page.addInitScript(() => localStorage.setItem('language', 'en'))
  await page.route('https://assets.example.test/**', (route) => route.fulfill({
    status: 200,
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"><rect width="120" height="80" fill="#d6e8ff"/><circle cx="60" cy="40" r="24" fill="#3276c3"/></svg>',
  }))
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace(/^\/api/, '')
    let body: unknown = {}
    if (path === '/setup/status') body = setupStatus
    else if (path === '/auth/status') body = { authenticated: true }
    else if (path === '/settings/ui') body = { backgroundUrl: '', assetPublicUrlDebug: false }
    else if (path === '/config/public') body = setupStatus.config
    else if (path === '/drafts') body = { drafts: [] }
    else if (path === '/posts/tree') body = {
      posts: options.withAssets ? [{ relativeId: 'notes/mobile-editor', title: 'Mobile writing workspace', path: 'source/_posts/notes/mobile-editor.md' }] : [],
      tree: [],
    }
    else if (path.startsWith('/drafts/')) body = {
      id: decodeURIComponent(path.split('/').at(-1) ?? ''),
      relativeId: options.draftRelativeId ?? 'notes/mobile-editor',
      sourceRelativeId: options.withAssets ? 'notes/mobile-editor' : undefined,
      title: 'Mobile writing workspace',
      markdown,
      updatedAt: '2026-01-01T00:00:00.000Z',
    }
    else if (path.startsWith('/assets')) body = { manifest: { assets: options.withAssets ? fixtureTempAssets : [] } }
    else if (path.startsWith('/posts/assets')) body = { relativeId: 'notes/mobile-editor', assets: options.withAssets ? fixtureSourceAssets : [] }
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
    const geometry = await page.evaluate(() => {
      const toolbar = document.querySelector('[role="toolbar"][aria-label="Markdown formatting toolbar"]')!
      const editor = document.querySelector('.cm-editor')!
      let workspace = editor.parentElement
      while (workspace && getComputedStyle(workspace).display !== 'grid') workspace = workspace.parentElement
      const toolbarRect = toolbar.getBoundingClientRect()
      const editorRect = editor.getBoundingClientRect()
      const workspaceRect = workspace?.getBoundingClientRect()
      return {
        toolbarTop: toolbarRect.top,
        toolbarBottom: toolbarRect.bottom,
        editorTop: editorRect.top,
        editorBottom: editorRect.bottom,
        workspaceBottom: workspaceRect?.bottom ?? editorRect.bottom,
        toolbarHeight: toolbarRect.height,
      }
    })
    expect(geometry.toolbarBottom).toBeLessThanOrEqual(geometry.editorTop + 1)
    expect(geometry.toolbarHeight).toBeLessThan(64)
    if (viewport.width <= 720) expect(geometry.workspaceBottom - geometry.editorBottom).toBeLessThan(72)
    if (viewport.width <= 720) {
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

test('mobile draft deletion opens an independent confirmation dialog', async ({ page }) => {
  await installEditorApiMocks(page)
  await page.setViewportSize({ width: 390, height: 844 })
  const deleteRequests: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'DELETE') deleteRequests.push(request.url())
  })
  await page.goto('/drafts/edit?draftId=fixture-draft')
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete draft' }).click()

  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('This action cannot be undone.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  expect(deleteRequests).toHaveLength(0)
})

test('a draft with no post ID explains the save path and opens its field', async ({ page }) => {
  await installEditorApiMocks(page, undefined, { draftRelativeId: '' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/drafts/edit?draftId=fixture-draft')

  const save = page.getByRole('button', { name: 'Save to cloud drafts' })
  await expect(save).toBeDisabled()
  await expect(page.getByRole('alert')).toContainText('Open Resources and document info')
  await page.getByRole('button', { name: 'Resources and document info' }).click()

  const postId = page.getByRole('textbox', { name: 'Post ID' })
  await expect(postId).toBeVisible()
  await postId.fill('notes/new-post')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('button', { name: 'Close side panel' }).click()
  await expect(save).toBeEnabled()
})

test('mobile source-post deletion opens an independent confirmation dialog', async ({ page }) => {
  await installEditorApiMocks(page)
  await page.setViewportSize({ width: 390, height: 844 })
  const deleteRequests: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/posts/delete')) deleteRequests.push(request.url())
  })
  await page.goto('/posts/edit?relativeId=notes/mobile-editor')
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete post' }).click()

  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('This action cannot be undone.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  expect(deleteRequests).toHaveLength(0)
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

test('Split content columns stay aligned through resizing, drawer changes and theme switches', async ({ page }, testInfo) => {
  await installEditorApiMocks(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/drafts/edit?draftId=fixture-draft')
  await page.getByRole('tab', { name: 'Split View' }).click()

  const assertAligned = async () => {
    const geometry = await page.evaluate(() => {
      const editor = document.querySelector('.cm-scroller')!.getBoundingClientRect()
      const preview = document.querySelector('[data-testid="markdown-preview-scroll"]')!.getBoundingClientRect()
      return { topDelta: Math.abs(editor.top - preview.top), bottomDelta: Math.abs(editor.bottom - preview.bottom), heightDelta: Math.abs(editor.height - preview.height) }
    })
    expect(geometry.topDelta).toBeLessThanOrEqual(2)
    expect(geometry.bottomDelta).toBeLessThanOrEqual(2)
    expect(geometry.heightDelta).toBeLessThanOrEqual(2)
  }

  await expect(page.getByTestId('markdown-preview-scroll')).toBeVisible()
  await assertAligned()
  await page.screenshot({ path: testInfo.outputPath('split-light.png'), fullPage: false })

  const editor = page.locator('.cm-scroller')
  const firstWidth = (await editor.boundingBox())!.width
  const separator = page.getByRole('separator', { name: 'Resize editor and preview widths' })
  const separatorBox = (await separator.boundingBox())!
  await page.mouse.move(separatorBox.x + separatorBox.width / 2, separatorBox.y + separatorBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(separatorBox.x + separatorBox.width / 2 + 140, separatorBox.y + separatorBox.height / 2)
  await page.mouse.up()
  await expect.poll(async () => (await editor.boundingBox())!.width).not.toBe(firstWidth)
  await assertAligned()

  for (const viewport of [{ width: 1360, height: 760 }, { width: 1600, height: 1040 }]) {
    await page.setViewportSize(viewport)
    await assertAligned()
  }

  await page.setViewportSize({ width: 1920, height: 960 })
  await page.getByRole('button', { name: 'Resources and document info' }).click()
  const inlineDrawer = page.getByTestId('article-inline-drawer')
  await expect(inlineDrawer).toBeVisible()
  await expect.poll(async () => {
    const rect = await inlineDrawer.boundingBox()
    return rect ? Math.abs(rect.x + rect.width - 1920) : Infinity
  }).toBeLessThanOrEqual(2)
  expect((await inlineDrawer.boundingBox())!.width).toBe(320)
  await assertAligned()
  await page.screenshot({ path: testInfo.outputPath('split-inline-drawer.png'), fullPage: false })

  await page.evaluate(() => localStorage.setItem('theme', 'dark'))
  await page.reload()
  await page.getByRole('tab', { name: 'Split View' }).click()
  await expect(page.getByTestId('markdown-preview-scroll')).toBeVisible()
  await assertAligned()
  await page.screenshot({ path: testInfo.outputPath('split-dark.png'), fullPage: false })
  await page.close({ runBeforeUnload: false })
})

test('asset rows remain compact and keep all actions reachable from narrow through inline drawers', async ({ page }, testInfo) => {
  await installEditorApiMocks(page, undefined, { withAssets: true })
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto('/drafts/edit?draftId=fixture-draft')
  await page.getByRole('button', { name: 'Resources and document info' }).click()

  const items = page.getByTestId('markdown-asset-item')
  await expect(items).toHaveCount(2)
  const tempItem = items.filter({ hasText: fixtureTempAssets[0]!.filename })
  const sourceItem = items.filter({ hasText: fixtureSourceAssets[0]!.filename })
  await expect(tempItem.getByRole('button', { name: `Insert: ${fixtureTempAssets[0]!.filename}` })).toBeVisible()
  await expect(tempItem.getByRole('button', { name: `More actions: ${fixtureTempAssets[0]!.filename}` })).toBeVisible()

  for (const width of [320, 360, 480, 600, 1920]) {
    await page.setViewportSize({ width, height: width === 1920 ? 960 : 800 })
    for (const item of [tempItem, sourceItem]) {
      const geometry = await item.evaluate((node) => {
        const filename = node.querySelector('[data-testid="markdown-asset-filename"]')
        const rect = node.getBoundingClientRect()
        return {
          height: rect.height,
          width: rect.width,
          scrollWidth: node.scrollWidth,
          clientWidth: node.clientWidth,
          filenameWidth: filename?.getBoundingClientRect().width ?? 0,
          whiteSpace: filename ? getComputedStyle(filename).whiteSpace : '',
          textOverflow: filename ? getComputedStyle(filename).textOverflow : '',
        }
      })
      expect(geometry.height).toBeLessThan(92)
      expect(geometry.width).toBeGreaterThan(200)
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth)
      expect(geometry.filenameWidth).toBeGreaterThan(72)
      expect(geometry.whiteSpace).toBe('nowrap')
      expect(geometry.textOverflow).toBe('ellipsis')
    }
  }

  await tempItem.getByRole('button', { name: `More actions: ${fixtureTempAssets[0]!.filename}` }).click()
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Preview' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Compress' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const deleteDialog = page.getByRole('dialog')
  await expect(deleteDialog).toContainText(fixtureTempAssets[0]!.filename)
  await deleteDialog.getByRole('button', { name: 'Cancel' }).click()

  await page.setViewportSize({ width: 1920, height: 960 })
  await page.screenshot({ path: testInfo.outputPath('assets-light.png'), fullPage: false })
  await page.evaluate(() => localStorage.setItem('theme', 'dark'))
  await page.reload()
  await page.getByRole('button', { name: 'Resources and document info' }).click()
  await expect(items).toHaveCount(2)
  const panel = page.getByTestId('markdown-asset-panel')
  await expect(panel).toBeVisible()
  const inlineDrawer = page.getByTestId('article-inline-drawer')
  await expect.poll(async () => {
    const rect = await inlineDrawer.boundingBox()
    return rect ? Math.abs(rect.x + rect.width - 1920) : Infinity
  }).toBeLessThanOrEqual(2)
  const drawerRect = await inlineDrawer.boundingBox()
  const panelRect = await panel.boundingBox()
  expect(drawerRect?.width).toBe(320)
  expect(panelRect!.x).toBeGreaterThanOrEqual(drawerRect!.x)
  expect(panelRect!.x + panelRect!.width).toBeLessThanOrEqual(drawerRect!.x + drawerRect!.width)
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1920)
  await page.screenshot({ path: testInfo.outputPath('assets-dark.png'), fullPage: false })
  await inlineDrawer.getByRole('button', { name: 'Close side panel' }).click()
  await expect(inlineDrawer).toHaveCount(0)
  await expect(page.locator('.cm-editor')).toBeVisible()
  await page.getByRole('button', { name: 'Resources and document info' }).click()
  await expect(items).toHaveCount(2)
})
