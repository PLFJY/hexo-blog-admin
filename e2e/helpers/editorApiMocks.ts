import type { Page } from '@playwright/test'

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

export const fixtureTempAssets = [{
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

export const fixtureSourceAssets = [{
  kind: 'source' as const,
  sha: 'source-image-sha',
  filename: 'natsumi-browser-远程资源-very-long-descriptive-image-name.svg',
  repoPath: 'source/images/fixtures/natsumi-browser-远程资源-very-long-descriptive-image-name.svg',
  markdownPath: '/images/fixtures/natsumi-browser-远程资源-very-long-descriptive-image-name.svg',
  size: 143360,
  publicUrl: 'https://assets.example.test/natsumi.svg',
}]

export async function installEditorApiMocks(
  page: Page,
  markdown = '# Mobile writing workspace\n\nA line to edit.\n',
  options: { withAssets?: boolean; draftRelativeId?: string } = {},
) {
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
      post: { relativeId: 'notes/mobile-editor', title: 'Mobile writing workspace', path: 'source/_posts/notes/mobile-editor.md' },
      markdown,
      sha: 'mock-sha',
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}
