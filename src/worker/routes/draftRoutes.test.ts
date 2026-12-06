import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DraftAsset } from '../../shared/assetTypes'
import type { DraftRecord } from '../../shared/draftTypes'
import type { WorkerEnv } from '../env'
import { getDraft, saveDraft } from '../services/d1/d1Drafts'

const mocks = vi.hoisted(() => ({
  createBatchCommit: vi.fn(),
  findCommitByOperationId: vi.fn(),
  getAdminIndex: vi.fn(),
  getPostSourceAssets: vi.fn(),
  getDraftAsset: vi.fn(),
  getDraftAssetManifest: vi.fn(),
  manifestAssets: [] as DraftAsset[],
}))

vi.mock('../services/github/githubGitCommit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/github/githubGitCommit')>()
  return { ...actual, createBatchCommit: mocks.createBatchCommit, findCommitByOperationId: mocks.findCommitByOperationId }
})
vi.mock('../services/github/githubContent', () => ({ getGitHubFileBase64: vi.fn() }))
vi.mock('../services/indexer/adminIndex', () => ({ getAdminIndex: mocks.getAdminIndex }))
vi.mock('../services/indexer/postAssetIndex', () => ({ getPostSourceAssets: mocks.getPostSourceAssets }))
vi.mock('../services/d1/d1DraftAssets', () => ({
  getDraftAsset: mocks.getDraftAsset,
  getDraftAssetManifest: mocks.getDraftAssetManifest,
}))

import { handlePublishDraft } from './draftRoutes'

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

const request = (draft: DraftRecord, operationId = 'publish-test') => new Request('https://admin.example.test/api/drafts/publish', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ draftId: draft.id, expectedRevision: draft.revision, operationId }),
})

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
    mocks.createBatchCommit.mockReset().mockResolvedValue({ commitSha: 'commit-1' })
    mocks.findCommitByOperationId.mockReset().mockResolvedValue(undefined)
    mocks.getAdminIndex.mockReset().mockResolvedValue({ posts: [], tree: [] })
    mocks.getPostSourceAssets.mockReset().mockResolvedValue([])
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

    const response = await handlePublishDraft(env, request(draft))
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
    mocks.createBatchCommit.mockImplementation(async () => {
      enteredCommit()
      await commitGate
      return { commitSha: 'commit-race' }
    })

    const first = handlePublishDraft(env, request(draft, 'publish-a'))
    await commitEntered
    const second = await handlePublishDraft(env, request(draft, 'publish-b'))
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

    const response = await handlePublishDraft(env, request(draft))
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

    const first = await handlePublishDraft(env, request(draft, 'stable-operation'))
    const firstPayload = await first.json() as { cleanupPending?: boolean; commitSha?: string }
    expect(firstPayload).toMatchObject({ cleanupPending: true, commitSha: 'commit-1' })
    expect(await getDraft(env, draft.id)).not.toBeNull()

    const retry = await handlePublishDraft(env, request(draft, 'stable-operation'))
    const retryPayload = await retry.json() as { cleanupPending?: boolean; commitSha?: string }
    expect(retryPayload).toMatchObject({ cleanupPending: false, commitSha: 'commit-1' })
    expect(mocks.createBatchCommit).toHaveBeenCalledTimes(1)
    expect(await getDraft(env, draft.id)).toBeNull()
  })
})
