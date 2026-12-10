import { expect, test } from '@playwright/test'
import { installManagementMocks } from './helpers/managementApiMocks'

test('bookmarks editor inputs keep focus while typing', async ({ page }) => {
  await installManagementMocks(page)
  await page.route('**/api/customize/panel**', async (route) => {
    await route.fulfill({
      json: {
        panel: {
          id: 'redefine-bookmarks',
          adapterId: 'redefine',
          title: 'Bookmarks Manager',
          description: 'Edit bookmarks',
          fileIds: ['redefine-bookmarks-page', 'redefine-bookmarks-data'],
          group: 'data',
        },
        data: {
          page: {
            exists: true,
            path: 'source/bookmarks/index.md',
            frontMatter: { title: 'Bookmarks', date: '2026-01-01', template: 'bookmarks' },
            body: 'Bookmarks page',
          },
          categories: [{
            category: 'Tools',
            icon: '',
            items: [{ name: 'GitHub', link: 'https://github.com', description: 'Code hosting', image: '' }],
          }],
        },
        fileShas: { 'redefine-bookmarks-page': 'page-sha', 'redefine-bookmarks-data': 'data-sha' },
      },
    })
  })

  await page.goto('/customize/panel/redefine-bookmarks')

  const categoryName = page.getByRole('textbox', { name: 'Category name', exact: true })
  await categoryName.click()
  await categoryName.pressSequentially('X')
  await expect(categoryName).toBeFocused()
  await expect(categoryName).toHaveValue('ToolsX')

  const bookmarkName = page.getByRole('textbox', { name: 'Name', exact: true })
  await bookmarkName.click()
  await bookmarkName.pressSequentially('X')
  await expect(bookmarkName).toBeFocused()
  await expect(bookmarkName).toHaveValue('GitHubX')
})
