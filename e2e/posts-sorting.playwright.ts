import { expect, test } from '@playwright/test'
import { installManagementMocks } from './helpers/managementApiMocks'

const posts = [
  { relativeId: 'solo/latest', title: 'Solo Latest', path: 'source/_posts/solo/latest.md', publishedAt: '2025-12-01T00:00:00.000Z', date: '2025-12-01T00:00:00.000Z', updatedAt: '2020-01-01T00:00:00.000Z', published: true },
  { relativeId: 'middle/keep', title: 'Middle Keep', path: 'source/_posts/middle/keep.md', publishedAt: '2022-05-01T00:00:00.000Z', date: '2022-05-01T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z', published: true },
  { relativeId: 'beta/new', title: 'Beta New', path: 'source/_posts/beta/new.md', publishedAt: '2026-01-01T00:00:00.000Z', date: '2026-01-01T00:00:00.000Z', updatedAt: '2020-01-01T00:00:00.000Z', published: false },
  { relativeId: 'beta/old', title: 'Beta Old', path: 'source/_posts/beta/old.md', publishedAt: '2021-01-01T00:00:00.000Z', date: '2021-01-01T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z', published: true },
  { relativeId: 'aurora/direct', title: 'Aurora Keep', path: 'source/_posts/aurora/direct.md', publishedAt: '2023-01-01T00:00:00.000Z', date: '2023-01-01T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z', published: true },
  { relativeId: 'aurora/inner/newest', title: 'Inner Newest', path: 'source/_posts/aurora/inner/newest.md', publishedAt: '2025-01-01T00:00:00.000Z', date: '2025-01-01T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z', published: true },
  { relativeId: 'aurora/inner/oldest', title: 'Inner Oldest', path: 'source/_posts/aurora/inner/oldest.md', publishedAt: '2020-01-01T00:00:00.000Z', date: '2020-01-01T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z', published: true },
]

const postNode = (relativeId: string, name: string, sortPublishedAt: string) => ({ id: relativeId, name, type: 'post' as const, postRef: relativeId, sortPublishedAt })
const tree = [
  postNode('solo/latest', 'latest', '2025-12-01T00:00:00.000Z'),
  postNode('middle/keep', 'keep', '2022-05-01T00:00:00.000Z'),
  { id: 'beta', name: 'beta', type: 'folder' as const, sortPublishedAt: '2021-01-01T00:00:00.000Z', children: [
    postNode('beta/new', 'new', '2026-01-01T00:00:00.000Z'),
    postNode('beta/old', 'old', '2021-01-01T00:00:00.000Z'),
  ] },
  { id: 'aurora', name: 'aurora', type: 'folder' as const, sortPublishedAt: '2020-01-01T00:00:00.000Z', children: [
    postNode('aurora/direct', 'direct', '2023-01-01T00:00:00.000Z'),
    { id: 'aurora/inner', name: 'inner', type: 'folder' as const, sortPublishedAt: '2020-01-01T00:00:00.000Z', children: [
      postNode('aurora/inner/newest', 'newest', '2025-01-01T00:00:00.000Z'),
      postNode('aurora/inner/oldest', 'oldest', '2020-01-01T00:00:00.000Z'),
    ] },
  ] },
]

const index = { posts, tree, generatedAt: '2026-12-06T00:00:00.000Z' }

async function domNodeOrder(page: import('@playwright/test').Page) {
  return page.locator('[data-post-tree-node]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-post-tree-node')))
}

test('posts use the index publication order through filters, cache refresh, and deletion', async ({ page }) => {
  const cached = structuredClone(index)
  const refreshed = structuredClone(index)
  refreshed.generatedAt = '2026-12-07T00:00:00.000Z'
  refreshed.posts.forEach((post, offset) => {
    post.updatedAt = new Date(Date.parse('2030-01-01T00:00:00.000Z') + offset * 86_400_000).toISOString()
  })

  await page.addInitScript(({ cachedIndex }) => {
    localStorage.setItem('language', 'en')
    localStorage.setItem('admin_index_cache', JSON.stringify(cachedIndex))
    sessionStorage.setItem('posts-list-context', JSON.stringify({ view: { query: '', filter: 'all', sort: 'updated', collapsedFolders: [] }, scrollTop: 0 }))
  }, { cachedIndex: cached })
  await installManagementMocks(page)
  await page.route('**/api/posts/tree', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 250))
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(refreshed) })
  })

  await page.goto('/posts')
  const expectedInitial = ['post:solo/latest', 'post:middle/keep', 'folder:beta', 'post:beta/new', 'post:beta/old', 'folder:aurora', 'post:aurora/direct', 'folder:aurora/inner', 'post:aurora/inner/newest', 'post:aurora/inner/oldest']
  await expect(page.getByRole('combobox', { name: 'Sort by' })).toHaveValue('published')
  await expect.poll(() => domNodeOrder(page)).toEqual(expectedInitial)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('admin_index_cache') ?? 'null')?.generatedAt)).toBe(refreshed.generatedAt)
  await expect.poll(() => domNodeOrder(page)).toEqual(expectedInitial)
  await expect(page.getByText('Inner Oldest', { exact: true })).toBeVisible()

  await page.getByRole('textbox', { name: 'Search title, post ID, or path' }).fill('Keep')
  await expect.poll(() => domNodeOrder(page)).toEqual(['post:middle/keep', 'folder:aurora', 'post:aurora/direct'])
  await page.getByRole('textbox', { name: 'Search title, post ID, or path' }).fill('')
  await page.getByLabel('Front Matter status').selectOption('unpublished')
  await expect.poll(() => domNodeOrder(page)).toEqual(['folder:beta', 'post:beta/new'])

  await page.getByLabel('Front Matter status').selectOption('all')
  await page.getByRole('checkbox', { name: 'Inner Oldest' }).check()
  await page.getByRole('button', { name: 'Delete selected', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Delete selected', exact: true }).click()
  await expect(page.getByText('Inner Oldest', { exact: true })).toHaveCount(0)
  await expect.poll(() => domNodeOrder(page)).toEqual([
    'post:solo/latest', 'folder:aurora', 'folder:aurora/inner', 'post:aurora/inner/newest', 'post:aurora/direct',
    'post:middle/keep', 'folder:beta', 'post:beta/new', 'post:beta/old',
  ])
})
