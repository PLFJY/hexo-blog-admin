import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const posts = [
  { relativeId: 'notes/alpha', title: 'Alpha management post', path: 'source/_posts/notes/alpha.md', published: true, date: '2026-12-01', updatedAt: '2026-12-02' },
  { relativeId: 'notes/beta', title: 'Beta management post', path: 'source/_posts/notes/beta.md', published: false, date: '2026-11-01', updatedAt: '2026-11-02' },
]

const drafts = [
  { id: 'draft-alpha', generationId: 'generation-alpha', revision: 4, relativeId: 'notes/draft-alpha', title: 'Draft Alpha', markdown: '---\ntitle: Draft Alpha\n---\nBody', updatedAt: '2026-12-02T00:00:00.000Z' },
  { id: 'draft-beta', generationId: 'generation-beta', revision: 2, relativeId: 'notes/draft-beta', title: 'Draft Beta', markdown: '---\ntitle: Draft Beta\n---\nBody', updatedAt: '2026-11-02T00:00:00.000Z' },
]

const asset = {
  key: 'draft-assets/draft-alpha/alpha.png', draftId: 'draft-alpha', relativeId: 'notes/draft-alpha', filename: 'alpha.png',
  contentType: 'image/png', size: 2048, createdAt: '2026-12-02T00:00:00.000Z', markdownPath: '/draft-assets/alpha.png', finalRepoPath: 'source/images/alpha.png',
}

const index = {
  posts,
  tree: [{ id: 'notes', type: 'folder' as const, name: 'notes', children: posts.map((post) => ({ id: post.relativeId, type: 'post' as const, name: post.title, postRef: post.relativeId })) }],
  generatedAt: '2026-12-06T00:00:00.000Z',
  site: { title: 'A Hexo blog', author: 'Writer', url: 'https://blog.example.test', theme: { name: 'redefine', packageName: 'hexo-theme-redefine', packageVersion: '1.0.0', configPath: '_config.redefine.yml' } },
  customize: { detectedTheme: 'redefine', availableAdapters: ['common', 'redefine'], availablePanels: ['site-basic'], files: [{ id: 'site-config', path: '_config.yml', type: 'yaml', exists: true }, { id: 'redefine-config', path: '_config.redefine.yml', type: 'yaml', exists: true }] },
}

const setup = {
  configured: true, missing: [],
  config: { GITHUB_OWNER: 'owner', GITHUB_REPO: 'blog', GITHUB_BRANCH: 'main', POSTS_DIR: 'source/_posts', ADMIN_INDEX_PATH: 'source/_data/admin-index.json', BLOG_PUBLIC_URL: 'https://blog.example.test' },
}

async function installManagementMocks(page: Page) {
  const seen = {
    postBatches: [] as Array<{ relativeIds: string[] }>,
    draftDeletes: [] as Array<{ expectedRevision: number; expectedGenerationId: string }>,
    cacheDeletes: [] as Array<{ keys: string[] }>,
    userDeletes: [] as string[],
  }
  await page.addInitScript(() => localStorage.setItem('language', 'en'))
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.replace(/^\/api/, '')
    let body: unknown = {}
    if (path === '/setup/status') body = setup
    else if (path === '/auth/status') body = { authenticated: true, user: { username: 'admin', role: 'admin', builtIn: true } }
    else if (path === '/settings/ui' && request.method() === 'PUT') {
      await new Promise((resolve) => setTimeout(resolve, 150))
      body = request.postDataJSON()
    }
    else if (path === '/settings/ui') body = { backgroundUrl: '', assetPublicUrlDebug: false }
    else if (path === '/github/repo') body = { connected: true, fullName: 'owner/blog', defaultBranch: 'main' }
    else if (path === '/posts/tree' || path === '/index') body = index
    else if (path === '/drafts') body = { drafts }
    else if (path === '/assets/cache' && request.method() !== 'DELETE') body = { groups: [{ draftId: 'draft-alpha', relativeId: 'notes/draft-alpha', assets: [asset], count: 1, totalSize: asset.size, updatedAt: asset.createdAt }] }
    else if (path === '/users') body = { users: [{ username: 'admin', role: 'admin', builtIn: true }, { username: 'editor', role: 'user', builtIn: false }] }
    else if (path.startsWith('/users/') && request.method() === 'DELETE') {
      seen.userDeletes.push(decodeURIComponent(path.slice('/users/'.length)))
      body = { deleted: true }
    }
    else if (path.startsWith('/posts/content')) {
      const relativeId = url.searchParams.get('relativeId') ?? 'notes/alpha'
      body = { post: posts.find((post) => post.relativeId === relativeId), markdown: '# Post content', sha: `blob-${relativeId}` }
    } else if (path === '/posts/batch' && request.method() === 'POST') {
      const payload = request.postDataJSON() as { relativeIds?: string[] }
      seen.postBatches.push({ relativeIds: payload.relativeIds ?? [] })
      body = { commitSha: 'commit-batch', relativeIds: payload.relativeIds ?? [], action: 'delete', published: false }
    } else if (path === '/drafts/draft-alpha' && request.method() === 'DELETE') {
      seen.draftDeletes.push(request.postDataJSON() as { expectedRevision: number; expectedGenerationId: string })
      body = { deleted: true }
    } else if (path === '/assets/cache' && request.method() === 'DELETE') {
      const payload = request.postDataJSON() as { keys?: string[] }
      seen.cacheDeletes.push({ keys: payload.keys ?? [] })
      body = { deleted: (payload.keys ?? []).length }
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  return seen
}

test('management search, scoped actions, and responsive pages', async ({ page }, testInfo) => {
  test.setTimeout(600_000)
  const seen = await installManagementMocks(page)

  await page.goto('/posts')
  await expect(page.getByText('Alpha management post', { exact: true })).toBeVisible()
  await page.getByRole('textbox', { name: 'Search title, post ID, or path' }).fill('alpha')
  await page.getByLabel('Front Matter status').selectOption('published')
  await expect(page.getByText('Beta management post', { exact: true })).toHaveCount(0)
  await page.getByRole('checkbox', { name: 'Select all posts' }).check()
  await page.getByRole('button', { name: 'Delete selected', exact: true }).click()
  const postDialog = page.getByRole('dialog')
  await expect(postDialog.getByText('Delete selected posts?', { exact: true })).toBeVisible()
  await expect(postDialog.getByText(/delete 1 selected post/i)).toBeVisible()
  await postDialog.getByRole('button', { name: 'Delete selected', exact: true }).click()
  await expect(page.getByText('Alpha management post', { exact: true })).toHaveCount(0)
  expect(seen.postBatches).toEqual([{ relativeIds: ['notes/alpha'] }])

  await page.goto('/drafts')
  const draftSearch = page.getByRole('textbox', { name: 'Search title or post ID' })
  await draftSearch.fill('Draft Alpha')
  await page.getByRole('button', { name: 'Refresh list' }).click()
  await expect(draftSearch).toHaveValue('Draft Alpha')
  await expect(page.getByText('Draft Beta', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Delete draft' }).click()
  const draftDialog = page.getByRole('dialog')
  await expect(draftDialog.getByText('Delete draft?', { exact: true })).toBeVisible()
  await draftDialog.getByRole('button', { name: 'Delete draft' }).click()
  await expect(page.getByText('The cloud draft was deleted. Your local content is still available.', { exact: true })).toBeVisible()
  expect(seen.draftDeletes).toEqual([{ expectedRevision: 4, expectedGenerationId: 'generation-alpha' }])

  await page.goto('/cache')
  await page.getByRole('textbox', { name: 'Search filename, path, or post ID' }).fill('alpha.png')
  await page.getByRole('checkbox', { name: 'Select image alpha.png' }).check()
  await page.getByRole('button', { name: 'Delete selected (1)' }).click()
  const cacheDialog = page.getByRole('dialog')
  await expect(cacheDialog.getByText(/confirm these images are not referenced/i)).toBeVisible()
  await cacheDialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('Deleted 1 cache objects', { exact: true })).toBeVisible()
  expect(seen.cacheDeletes).toEqual([{ keys: [asset.key] }])

  await page.goto('/settings')
  const backgroundField = page.getByRole('textbox', { name: 'Admin background URL' })
  await backgroundField.fill('https://images.example.test/submitted.jpg')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await backgroundField.fill('https://images.example.test/edited-during-save.jpg')
  await expect(backgroundField).toHaveValue('https://images.example.test/edited-during-save.jpg')
  await expect(page.getByText('New changes are still unsaved.', { exact: true })).toBeVisible()
  const deleteButtons = page.getByRole('button', { name: 'Delete account', exact: true })
  await expect(deleteButtons.nth(0)).toBeDisabled()
  await deleteButtons.nth(1).click()
  const userDialog = page.getByRole('dialog')
  await expect(userDialog.getByText('Account editor will be deleted. This action cannot be undone.', { exact: true })).toBeVisible()
  await userDialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('editor', { exact: true })).toHaveCount(0)
  expect(seen.userDeletes).toEqual(['editor'])

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/posts')
  await page.getByRole('button', { name: 'Collapse navigation' }).click()
  await expect(page.getByRole('button', { name: 'Expand navigation' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Expand navigation' })).toBeVisible()
  await page.getByRole('button', { name: 'Expand navigation' }).click()

  const pages = [
    { path: '/', heading: 'Dashboard' },
    { path: '/posts', heading: 'Posts' },
    { path: '/drafts', heading: 'Drafts' },
    { path: '/cache', heading: 'Temp image management' },
    { path: '/settings', heading: 'Settings' },
    { path: '/hexo-settings', heading: 'Hexo Settings' },
    { path: '/theme-settings', heading: 'Redefine Settings' },
  ]
  for (const viewport of [{ width: 320, height: 760 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }, { width: 1440, height: 900 }, { width: 1920, height: 960 }]) {
    await page.setViewportSize(viewport)
    for (const entry of pages) {
      await page.goto(entry.path)
      await expect(page.locator('main')).toBeVisible()
      await expect(page.locator('main').getByText(entry.heading, { exact: true })).toBeVisible()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      if (entry.path === '/posts' && viewport.width <= 390) {
        const searchLabel = await page.getByText('Search title, post ID, or path', { exact: true }).first().boundingBox()
        const statusLabel = await page.getByText('Front Matter status', { exact: true }).first().boundingBox()
        expect(searchLabel).not.toBeNull()
        expect(statusLabel).not.toBeNull()
        expect(statusLabel!.y).toBeGreaterThan(searchLabel!.y + searchLabel!.height)
      }
      await page.screenshot({ path: testInfo.outputPath(`${entry.path.slice(1) || 'dashboard'}-${viewport.width}.png`), fullPage: false })
    }
  }
})
