import type { Page } from '@playwright/test'

export const posts = [
  { relativeId: 'notes/alpha', title: 'Alpha management post', path: 'source/_posts/notes/alpha.md', published: true, date: '2026-12-01', updatedAt: '2026-12-02' },
  { relativeId: 'notes/beta', title: 'Beta management post', path: 'source/_posts/notes/beta.md', published: false, date: '2026-11-01', updatedAt: '2026-11-02' },
]

const drafts = [
  { id: 'draft-alpha', generationId: 'generation-alpha', revision: 4, relativeId: 'notes/draft-alpha', title: 'Draft Alpha', markdown: '---\ntitle: Draft Alpha\n---\nBody', updatedAt: '2026-12-02T00:00:00.000Z' },
  { id: 'draft-beta', generationId: 'generation-beta', revision: 2, relativeId: 'notes/draft-beta', title: 'Draft Beta', markdown: '---\ntitle: Draft Beta\n---\nBody', updatedAt: '2026-11-02T00:00:00.000Z' },
]

export const asset = {
  key: 'draft-assets/draft-alpha/alpha.png', draftId: 'draft-alpha', relativeId: 'notes/draft-alpha', filename: 'alpha.png',
  contentType: 'image/png', size: 2048, createdAt: '2026-12-02T00:00:00.000Z', markdownPath: '/draft-assets/alpha.png', finalRepoPath: 'source/images/alpha.png',
}

export const index = {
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

export async function installManagementMocks(page: Page) {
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
    else if (path === '/config/public') body = setup.config
    else if (path === '/assets') body = { manifest: { assets: [] } }
    else if (path === '/posts/assets') body = { assets: [] }
    else if (path === '/posts/tree' || path === '/index') body = index
    else if (path === '/drafts') body = { drafts }
    else if (path.startsWith('/drafts/') && request.method() === 'GET') body = drafts.find((draft) => draft.id === path.split('/').at(-1))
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

