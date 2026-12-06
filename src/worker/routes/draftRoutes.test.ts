import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DraftAsset } from '../../shared/assetTypes'
import type { DraftRecord } from '../../shared/draftTypes'
import type { WorkerEnv } from '../env'
import { getDraft, saveDraft } from '../services/d1/d1Drafts'
import { createAssetFingerprint, createPublishBinding } from '../../shared/publishBinding'

const mocks = vi.hoisted(() => ({
  createBatchCommit: vi.fn(),
  findCommitByOperationId: vi.fn(),
  getAdminIndex: vi.fn(),
  getPostSourceAssets: vi.fn(),
  getDraftAsset: vi.fn(),
  getDraftAssetManifest: vi.fn(),
  getGitHubFile: vi.fn(),
  manifestAssets: [] as DraftAsset[],
}))

vi.mock('../services/github/githubGitCommit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/github/githubGitCommit')>()
  return { ...actual, createBatchCommit: mocks.createBatchCommit, findCommitByOperationId: mocks.findCommitByOperationId }
})
vi.mock('../services/github/githubContent', () => ({ getGitHubFile: mocks.getGitHubFile, getGitHubFileBase64: vi.fn() }))
vi.mock('../services/indexer/adminIndex', () => ({ getAdminIndex: mocks.getAdminIndex }))
vi.mock('../services/indexer/postAssetIndex', () => ({ getPostSourceAssets: mocks.getPostSourceAssets }))
vi.mock('../services/d1/d1DraftAssets', () => ({
  getDraftAsset: mocks.getDraftAsset,
  getDraftAssetManifest: mocks.getDraftAssetManifest,
}))

import { handlePublishDraft } from './draftRoutes'
import { handlePublishPost } from './postRoutes'

type SqliteValue = string | number | bigint | Uint8Array | null
type SqliteStatement = {
  run: (...values: SqliteValue[]) => { changes: number | bigint }
  get: (...values: SqliteValue[]) => unknown
  all: (...values: SqliteValue[]) => unknown[]
}
type SqliteDatabase = {
  exec: (sql: string) => void
  prepare: (sql: string) => SqliteStatement
  close: () => void
}

class SqliteD1Statement {
  private values: SqliteValue[] = []
  private readonly database: SqliteD1Database
  private readonly sql: string

  constructor(database: SqliteD1Database, sql: string) {
    this.database = database
    this.sql = sql
  }

  bind(...values: SqliteValue[]) {
    this.values = values
    return this
  }

  async run() {
    const result = this.database.sqlite.prepare(this.sql).run(...this.values)
    return { success: true, meta: { changes: Number(result.changes) } }
  }

  async first<T>() {
    return (this.database.sqlite.prepare(this.sql).get(...this.values) as T | undefined) ?? null
  }

  async all<T>() {
    const results = this.database.sqlite.prepare(this.sql).all(...this.values) as T[]
    return { success: true, results, meta: { changes: results.length } }
  }
}

class SqliteD1Database {
  readonly sqlite: SqliteDatabase

  constructor(sqlite: SqliteDatabase) {
    this.sqlite = sqlite
    sqlite.exec('PRAGMA foreign_keys = ON')
  }

  prepare(sql: string) {
    return new SqliteD1Statement(this, sql)
  }

  async batch(statements: SqliteD1Statement[]) {
    this.sqlite.exec('BEGIN IMMEDIATE')
    try {
      const results = []
      for (const statement of statements) results.push(await statement.run())
      this.sqlite.exec('COMMIT')
      return results
    } catch (error) {
      this.sqlite.exec('ROLLBACK')
      throw error
    }
  }

  close() {
    this.sqlite.close()
  }
}

const databases: SqliteD1Database[] = []
let env: WorkerEnv

async function createTestEnv() {
  const sqliteModule = await import('node:sqlite' as string) as unknown as {
    DatabaseSync: new (path: string) => SqliteDatabase
  }
  const database = new SqliteD1Database(new sqliteModule.DatabaseSync(':memory:'))
  databases.push(database)
  env = {
    BLOG_ADMIN_DB: database as unknown as D1Database,
    BLOG_ADMIN_KV: { delete: vi.fn().mockResolvedValue(undefined) } as unknown as KVNamespace,
    GITHUB_OWNER: 'owner',
    GITHUB_REPO: 'blog',
    GITHUB_BRANCH: 'main',
    POSTS_DIR: 'source/_posts',
    BLOG_PUBLIC_URL: 'https://blog.example.test',
    ADMIN_INDEX_PATH: '/admin-index.json',
  }
  return env
}

const request = async (draft: DraftRecord, operationId = 'publish-test', operationBinding?: string) => {
  const assetFingerprint = await createAssetFingerprint(mocks.manifestAssets)
  const binding = operationBinding ?? await createPublishBinding({
    operationKind: 'draft', repository: 'owner/blog', branch: 'main', documentId: draft.id, generationId: draft.generationId,
    revision: draft.revision, relativeId: draft.relativeId, sourceRevision: draft.sourceRevision,
    markdown: draft.markdown, assetFingerprint,
  })
  return new Request('https://admin.example.test/api/drafts/publish', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ draftId: draft.id, expectedRevision: draft.revision, expectedGenerationId: draft.generationId, relativeId: draft.relativeId, assetFingerprint, operationBinding: binding, operationId }),
  })
}

const fixtureAsset = (draft: DraftRecord): DraftAsset => ({
  key: 'assets/note-image.png',
  draftId: draft.id,
  relativeId: draft.relativeId,
  filename: 'note-image.png',
  contentType: 'image/png',
  size: 3,
  createdAt: '2026-01-01T00:00:00.000Z',
  markdownPath: '/draft-assets/note-image.png',
  finalRepoPath: 'source/images/note-image.png',
})

async function insertAsset(asset: DraftAsset) {
  await env.BLOG_ADMIN_DB!.prepare(`INSERT INTO draft_assets
    (id, draft_id, relative_id, r2_key, filename, content_type, size, markdown_path, final_repo_path, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`)
    .bind('asset-row-1', asset.draftId, asset.relativeId, asset.key, asset.filename, asset.contentType, asset.size, asset.markdownPath, asset.finalRepoPath, asset.createdAt)
    .run()
}

describe('handlePublishDraft', () => {
  beforeEach(() => {
    mocks.createBatchCommit.mockReset().mockImplementation(async (_env, request) => ({
      commitSha: 'commit-1',
      fileShas: Object.fromEntries(request.files.map((file: { path: string }) => [file.path, `blob-${file.path}`])),
    }))
    mocks.findCommitByOperationId.mockReset().mockResolvedValue(undefined)
    mocks.getAdminIndex.mockReset().mockResolvedValue({ posts: [], tree: [] })
    mocks.getPostSourceAssets.mockReset().mockResolvedValue([])
    mocks.getGitHubFile.mockReset().mockResolvedValue({ content: '# Current source', sha: 'blob-source-current' })
    mocks.getDraftAsset.mockReset().mockResolvedValue({ arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer })
    mocks.getDraftAssetManifest.mockReset().mockImplementation(async (_workerEnv: WorkerEnv, draftId: string, relativeId: string) => ({
      draftId,
      relativeId,
      assets: mocks.manifestAssets,
      updatedAt: '2026-01-01T00:00:00.000Z',
    }))
    mocks.manifestAssets = []
  })

  afterEach(() => {
    for (const database of databases.splice(0)) database.close()
  })

  it('rejects a stale publish revision before creating a GitHub commit', async () => {
    await createTestEnv()
    const draft = await saveDraft(env, { relativeId: 'notes/publish', title: '', markdown: '# Original' })
    await saveDraft(env, { relativeId: draft.relativeId, title: '', markdown: '# Newer', expectedRevision: draft.revision }, draft.id)

    const response = await handlePublishDraft(env, await request(draft))
    const payload = await response.json() as { code?: string; latestDraft?: DraftRecord }

    expect(response.status).toBe(409)
    expect(payload).toMatchObject({ code: 'REVISION_MISMATCH', latestDraft: { markdown: '# Newer', revision: 2 } })
    expect(mocks.createBatchCommit).not.toHaveBeenCalled()
  })

  it('prevents two concurrent publish operations from committing the same draft', async () => {
    await createTestEnv()
    const draft = await saveDraft(env, { relativeId: 'notes/publish-race', title: '', markdown: '# Publish once' })
    let enteredCommit!: () => void
    let releaseCommit!: () => void
    const commitEntered = new Promise<void>((resolve) => { enteredCommit = resolve })
    const commitGate = new Promise<void>((resolve) => { releaseCommit = resolve })
    mocks.createBatchCommit.mockImplementation(async (_env, request) => {
      enteredCommit()
      await commitGate
      return { commitSha: 'commit-race', fileShas: Object.fromEntries(request.files.map((file: { path: string }) => [file.path, `blob-${file.path}`])) }
    })

    const first = handlePublishDraft(env, await request(draft, 'publish-a'))
    await commitEntered
    const second = await handlePublishDraft(env, await request(draft, 'publish-b'))
    const secondPayload = await second.json() as { code?: string }

    expect(second.status).toBe(409)
    expect(secondPayload.code).toBe('DRAFT_BUSY')
    releaseCommit()
    const firstResponse = await first
    expect(firstResponse.status).toBe(200)
    expect(mocks.createBatchCommit).toHaveBeenCalledTimes(1)
    expect(await getDraft(env, draft.id)).toBeNull()
  })

  it('blocks publishing when a staged image required by the draft is missing', async () => {
    await createTestEnv()
    const draft = await saveDraft(env, { relativeId: 'notes/missing-image', title: '', markdown: '# Image' })
    const asset = fixtureAsset(draft)
    mocks.manifestAssets = [asset]
    mocks.getDraftAsset.mockResolvedValue(null)

    const response = await handlePublishDraft(env, await request(draft))
    const payload = await response.json() as { error?: string; message?: string }
    const latest = await getDraft(env, draft.id)
    const lock = await env.BLOG_ADMIN_DB!.prepare('SELECT publish_token FROM drafts WHERE id = ?1').bind(draft.id).first<{ publish_token: string | null }>()

    expect(response.status).toBe(409)
    expect(payload).toMatchObject({ error: 'ASSET_MISSING', message: asset.filename })
    expect(latest?.markdown).toBe('# Image')
    expect(lock?.publish_token).toBeNull()
    expect(mocks.createBatchCommit).not.toHaveBeenCalled()
  })

  it('recovers a successful GitHub commit after R2 cleanup fails without committing twice', async () => {
    await createTestEnv()
    const draft = await saveDraft(env, { relativeId: 'notes/cleanup-retry', title: '', markdown: '# Keep this commit' })
    const asset = fixtureAsset(draft)
    mocks.manifestAssets = [asset]
    await insertAsset(asset)
    mocks.findCommitByOperationId.mockResolvedValueOnce(undefined).mockResolvedValueOnce('commit-1')
    const deleteBlob = env.BLOG_ADMIN_KV!.delete as ReturnType<typeof vi.fn>
    deleteBlob.mockRejectedValueOnce(new Error('R2 temporarily unavailable'))

    const first = await handlePublishDraft(env, await request(draft, 'stable-operation'))
    const firstPayload = await first.json() as { cleanupPending?: boolean; commitSha?: string }
    expect(firstPayload).toMatchObject({ cleanupPending: true, commitSha: 'commit-1' })
    expect(await getDraft(env, draft.id)).not.toBeNull()

    const retry = await handlePublishDraft(env, await request(draft, 'stable-operation'))
    const retryPayload = await retry.json() as { cleanupPending?: boolean; commitSha?: string }
    expect(retryPayload).toMatchObject({ cleanupPending: false, commitSha: 'commit-1' })
    expect(mocks.createBatchCommit).toHaveBeenCalledTimes(1)
    expect(await getDraft(env, draft.id)).toBeNull()
  })

  it('rejects reuse of an operation ID for a different publish binding', async () => {
    await createTestEnv()
    const draft = await saveDraft(env, { relativeId: 'notes/reused-operation', title: '', markdown: '# Bound version' })
    const first = await handlePublishDraft(env, await request(draft, 'reused-operation'))
    expect(first.status).toBe(200)

    const reused = await handlePublishDraft(env, await request(draft, 'reused-operation', 'different-binding'))
    const payload = await reused.json() as { code?: string }
    expect(reused.status).toBe(409)
    expect(payload.code).toBe('OPERATION_ID_REUSED')
    expect(mocks.createBatchCommit).toHaveBeenCalledTimes(1)
  })

  it('requires an explicit source baseline review for a legacy derived draft', async () => {
    await createTestEnv()
    const draft = await saveDraft(env, {
      relativeId: 'notes/legacy-derived',
      sourceRelativeId: 'notes/source',
      title: '',
      markdown: '# Keep this derived draft',
    })
    mocks.getAdminIndex.mockResolvedValue({ posts: [{ relativeId: 'notes/source', path: 'source/_posts/notes/source.md' }], tree: [] })

    const response = await handlePublishDraft(env, await request(draft))
    const payload = await response.json() as { code?: string; sourceReview?: { relativeId: string; markdown: string; sha?: string } }

    expect(response.status).toBe(409)
    expect(payload).toMatchObject({
      code: 'SOURCE_REVISION_REQUIRED',
      sourceReview: { relativeId: 'notes/source', markdown: '# Current source', sha: 'blob-source-current' },
    })
    expect(await getDraft(env, draft.id)).toMatchObject({ markdown: '# Keep this derived draft', sourceRevision: undefined })
    expect(mocks.createBatchCommit).not.toHaveBeenCalled()
  })
})

describe('handlePublishPost', () => {
  afterEach(() => {
    for (const database of databases.splice(0)) database.close()
  })
  beforeEach(async () => {
    await createTestEnv()
    mocks.createBatchCommit.mockReset().mockImplementation(async (_workerEnv, requestBody) => ({
      commitSha: 'source-commit-1',
      fileShas: Object.fromEntries(requestBody.files.map((file: { path: string }) => [file.path, `blob-${file.path}`])),
    }))
    mocks.findCommitByOperationId.mockReset().mockResolvedValue(undefined)
    mocks.getAdminIndex.mockReset().mockResolvedValue({ posts: [{ relativeId: 'notes/direct-publish', path: 'source/_posts/notes/direct-publish.md' }], tree: [] })
    mocks.getDraftAssetManifest.mockReset().mockImplementation(async (_workerEnv: WorkerEnv, draftId: string, relativeId: string) => ({
      draftId, relativeId, assets: mocks.manifestAssets, updatedAt: '2026-01-01T00:00:00.000Z',
    }))
    mocks.manifestAssets = []
  })

  const sourceRequest = async (markdown: string, operationId = 'source-publish', expectedSha = 'source-blob-1') => {
    const assetFingerprint = await createAssetFingerprint(mocks.manifestAssets)
    const operationBinding = await createPublishBinding({
      operationKind: 'source-post', repository: 'owner/blog', branch: 'main',
      documentId: 'notes/direct-publish', generationId: expectedSha, revision: 0,
      relativeId: 'notes/direct-publish', sourceRevision: expectedSha, markdown, assetFingerprint,
    })
    return new Request('https://admin.example.test/api/posts/publish', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ relativeId: 'notes/direct-publish', markdown, expectedSha, assetFingerprint, operationBinding, operationId }),
    })
  }

  it('guards the source Blob SHA and returns the committed Markdown Blob SHA', async () => {
    mocks.getGitHubFile.mockResolvedValue({ content: '---\ntitle: Direct\ndate: 2026-01-01\n---\n\n# Old', sha: 'source-blob-1' })
    const response = await handlePublishPost(env, await sourceRequest('---\ntitle: Direct\ndate: 2026-01-01\n---\n\n# New'))
    const payload = await response.json() as { commitSha?: string; markdownSha?: string }

    expect(response.status).toBe(200)
    expect(payload).toMatchObject({ commitSha: 'source-commit-1', markdownSha: 'blob-source/_posts/notes/direct-publish.md' })
    expect(mocks.createBatchCommit.mock.calls[0]?.[1]).toMatchObject({
      expectedFiles: { 'source/_posts/notes/direct-publish.md': 'source-blob-1' },
      operationId: 'source-publish',
    })
    expect(await getDraft(env, 'notes/direct-publish')).toBeNull()
  })

  it('keeps a later same-name draft out of an earlier publish recovery cleanup', async () => {
    mocks.getGitHubFile.mockResolvedValue({ content: '# Old', sha: 'source-blob-1' })
    const markdown = '---\ntitle: Direct\ndate: 2026-01-01\n---\n\n# New'
    const request = await sourceRequest(markdown, 'source-publish-stable')
    const first = await handlePublishPost(env, request)
    expect(first.status).toBe(200)
    expect(await getDraft(env, 'notes/direct-publish')).toBeNull()

    const laterDraft = await saveDraft(env, { relativeId: 'notes/direct-publish', title: 'Later', markdown: '# Later draft' })
    const recovered = await handlePublishPost(env, await sourceRequest(markdown, 'source-publish-stable'))
    const payload = await recovered.json() as { cleanupPending?: boolean }

    expect(payload.cleanupPending).toBe(true)
    expect(await getDraft(env, laterDraft.id)).toMatchObject({ generationId: laterDraft.generationId, markdown: '# Later draft' })
  })

  it('explains when a same-path cloud draft prevents direct source publishing', async () => {
    const draft = await saveDraft(env, { relativeId: 'notes/direct-publish', title: 'Existing', markdown: '# Keep this draft' })
    const response = await handlePublishPost(env, await sourceRequest('# Direct source'))
    const payload = await response.json() as { code?: string; message?: string }

    expect(response.status).toBe(409)
    expect(payload.code).toBe('DRAFT_EXISTS')
    expect(payload.message).toContain('left unchanged')
    expect(await getDraft(env, draft.id)).toMatchObject({ markdown: '# Keep this draft' })
    expect(mocks.createBatchCommit).not.toHaveBeenCalled()
  })

  it('returns a client update protocol error for older publishers', async () => {
    const response = await handlePublishPost(env, new Request('https://admin.example.test/api/posts/publish', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ relativeId: 'notes/direct-publish', markdown: '# Legacy client' }),
    }))
    const payload = await response.json() as { error?: string; code?: string }
    expect(response.status).toBe(409)
    expect(payload).toMatchObject({ error: 'CLIENT_UPDATE_REQUIRED', code: 'CLIENT_UPDATE_REQUIRED' })
  })

  it('does not substitute the commit SHA when the Markdown Blob SHA is unknown', async () => {
    mocks.getGitHubFile.mockResolvedValue({ content: '# Old', sha: 'source-blob-1' })
    mocks.createBatchCommit.mockResolvedValue({ commitSha: 'source-commit-without-file-sha', fileShas: {} })
    const response = await handlePublishPost(env, await sourceRequest('# New'))
    const payload = await response.json() as { commitSha?: string; markdownSha?: string }
    expect(payload.commitSha).toBe('source-commit-without-file-sha')
    expect(payload.markdownSha).toBeUndefined()
  })

  it('blocks a stale source version and refuses a missing staged image', async () => {
    mocks.getGitHubFile.mockResolvedValue({ content: '# Current', sha: 'source-blob-new' })
    const stale = await handlePublishPost(env, await sourceRequest('# Candidate'))
    expect(stale.status).toBe(409)
    expect(mocks.createBatchCommit).not.toHaveBeenCalled()

    mocks.getGitHubFile.mockResolvedValue({ content: '# Current', sha: 'source-blob-1' })
    mocks.manifestAssets = [{
      key: 'assets/direct/image.png', draftId: 'notes/direct-publish', relativeId: 'notes/direct-publish',
      filename: 'image.png', contentType: 'image/png', size: 3, createdAt: '2026-01-01T00:00:00.000Z',
      markdownPath: '/draft-assets/image.png', finalRepoPath: 'source/images/image.png',
    }]
    mocks.getDraftAsset.mockResolvedValue(null)
    const missing = await handlePublishPost(env, await sourceRequest('# Candidate', 'missing-image'))
    const payload = await missing.json() as { error?: string; message?: string }
    expect(missing.status).toBe(409)
    expect(payload.error).toBe('ASSET_MISSING')
    expect(mocks.createBatchCommit).not.toHaveBeenCalled()
  })
})
