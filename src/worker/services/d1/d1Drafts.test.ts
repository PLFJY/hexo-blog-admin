import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkerEnv } from '../../env'
import { acquireDraftPublishLock, deleteDraft, deleteDrafts, DraftConflictError, DraftNotFoundError, getDraft, listDrafts, renewDraftPublishLock, saveDraft } from './d1Drafts'

const assetBlobMocks = vi.hoisted(() => ({
  deleteAssetBlob: vi.fn(async () => undefined),
  putAssetBlob: vi.fn(async () => undefined),
}))

vi.mock('../storage/assetBlobStore', () => assetBlobMocks)

import { putDraftAsset } from './d1DraftAssets'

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
  readonly sql: string
  private readonly database: SqliteD1Database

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

  async first<T>(): Promise<T | null> {
    return (this.database.sqlite.prepare(this.sql).get(...this.values) as T | undefined) ?? null
  }

  async all<T>() {
    const results = this.database.sqlite.prepare(this.sql).all(...this.values) as T[]
    return { success: true, results, meta: { changes: results.length } }
  }
}

class SqliteD1Database {
  readonly sqlite: SqliteDatabase

  constructor(database: SqliteDatabase) {
    this.sqlite = database
    this.sqlite.exec('PRAGMA foreign_keys = ON')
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
const makeEnv = async (): Promise<WorkerEnv> => {
  const sqliteModule = await import('node:sqlite' as string) as unknown as {
    DatabaseSync: new (path: string) => SqliteDatabase
  }
  const database = new SqliteD1Database(new sqliteModule.DatabaseSync(':memory:'))
  databases.push(database)
  return { BLOG_ADMIN_DB: database as unknown as D1Database }
}

const createRequest = (relativeId: string, markdown: string, expectedRevision?: number, sourceRevision?: string) => ({
  relativeId,
  sourceRelativeId: sourceRevision ? relativeId : undefined,
  sourceRevision,
  title: '',
  markdown,
  expectedRevision,
})

afterEach(() => {
  for (const database of databases.splice(0)) database.close()
})

beforeEach(() => {
  assetBlobMocks.deleteAssetBlob.mockReset().mockResolvedValue(undefined)
  assetBlobMocks.putAssetBlob.mockReset().mockResolvedValue(undefined)
})

describe('D1 draft revisions with SQLite', () => {
  it('creates revision 1, makes exact retries idempotent and rejects a different duplicate path', async () => {
    const env = await makeEnv()
    const created = await saveDraft(env, createRequest('notes/new', '# First'))

    expect(created.revision).toBe(1)
    expect(await saveDraft(env, createRequest('notes/new', '# First'))).toEqual(created)
    await expect(saveDraft(env, createRequest('notes/new', '# Competing create'))).rejects.toMatchObject({
      code: 'DRAFT_EXISTS',
    })
    expect(await getDraft(env, created.id)).toEqual(created)
  })

  it('preserves source blob baselines and rejects writes from a deleted draft generation', async () => {
    const env = await makeEnv()
    const original = await saveDraft(env, createRequest('notes/source', '# Derived', undefined, 'blob-source-1'))
    expect(original).toMatchObject({ sourceRelativeId: 'notes/source', sourceRevision: 'blob-source-1' })

    const edited = await saveDraft(env, {
      ...createRequest('notes/source', '# Edited', original.revision),
      expectedGenerationId: original.generationId,
    }, original.id)
    expect(edited).toMatchObject({ generationId: original.generationId, sourceRevision: 'blob-source-1' })

    await deleteDraft(env, edited.id, edited.revision, undefined, edited.generationId)
    const recreated = await saveDraft(env, createRequest('notes/source', '# Recreated'))
    expect(recreated.generationId).not.toBe(edited.generationId)
    await expect(saveDraft(env, {
      ...createRequest('notes/source', '# Stale update', edited.revision),
      expectedGenerationId: edited.generationId,
    }, recreated.id)).rejects.toMatchObject({ code: 'REVISION_MISMATCH' })
  })

  it('allows only one of two different concurrent creates for the same path', async () => {
    const env = await makeEnv()
    const results = await Promise.allSettled([
      saveDraft(env, createRequest('notes/same-path', '# Writer A')),
      saveDraft(env, createRequest('notes/same-path', '# Writer B')),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((result) => result.status === 'rejected')
    expect(rejected?.status === 'rejected' && rejected.reason).toMatchObject({ code: 'DRAFT_EXISTS' })
    const drafts = await listDrafts(env)
    expect(drafts).toHaveLength(1)
    expect(['# Writer A', '# Writer B']).toContain(drafts[0]?.markdown)
  })

  it('accepts exactly one writer when two updates use the same revision', async () => {
    const env = await makeEnv()
    const created = await saveDraft(env, createRequest('notes/race', '# Base'))
    const results = await Promise.allSettled([
      saveDraft(env, createRequest('notes/race', '# Writer A', created.revision), created.id),
      saveDraft(env, createRequest('notes/race', '# Writer B', created.revision), created.id),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((result) => result.status === 'rejected')
    expect(rejected?.status === 'rejected' && rejected.reason).toBeInstanceOf(DraftConflictError)
    const latest = await getDraft(env, created.id)
    expect(latest?.revision).toBe(2)
    expect(['# Writer A', '# Writer B']).toContain(latest?.markdown)
  })

  it('prevents a late stale write from replacing the accepted version', async () => {
    const env = await makeEnv()
    const created = await saveDraft(env, createRequest('notes/late', '# Base'))
    const saved = await saveDraft(env, createRequest('notes/late', '# Newer', created.revision), created.id)

    await expect(saveDraft(env, createRequest('notes/late', '# Late', created.revision), created.id))
      .rejects.toMatchObject({ code: 'REVISION_MISMATCH', latestDraft: saved })
    expect(await getDraft(env, created.id)).toEqual(saved)
  })

  it('does not recreate a deleted draft when an old client updates it', async () => {
    const env = await makeEnv()
    const created = await saveDraft(env, createRequest('notes/deleted', '# Base'))
    await env.BLOG_ADMIN_DB!.prepare('DELETE FROM drafts WHERE id = ?1').bind(created.id).run()

    await expect(saveDraft(env, createRequest('notes/deleted', '# Should stay deleted'), created.id))
      .rejects.toBeInstanceOf(DraftNotFoundError)
    expect(await getDraft(env, created.id)).toBeNull()
  })

  it('requires the expected generation when deleting drafts in a batch', async () => {
    const env = await makeEnv()
    const draft = await saveDraft(env, createRequest('notes/batch-generation', '# Keep'))
    const now = '2026-01-01T00:00:00.000Z'
    await env.BLOG_ADMIN_DB!.prepare(`INSERT INTO draft_assets
      (id, draft_id, relative_id, r2_key, filename, content_type, size, markdown_path, final_repo_path, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`)
      .bind('asset-batch', draft.id, draft.relativeId, 'asset/batch-generation', 'image.png', 'image/png', 4, 'image.png', 'source/image.png', now).run()

    await expect(deleteDrafts(env, [{ id: draft.id, expectedRevision: draft.revision, expectedGenerationId: 'old-generation' }]))
      .rejects.toMatchObject({ code: 'REVISION_MISMATCH' })
    expect(await getDraft(env, draft.id)).toEqual(draft)
    expect(assetBlobMocks.deleteAssetBlob).not.toHaveBeenCalled()

    await expect(deleteDrafts(env, [{ id: draft.id, expectedRevision: draft.revision, expectedGenerationId: draft.generationId }]))
      .resolves.toMatchObject({ deleted: 1 })
    expect(await getDraft(env, draft.id)).toBeNull()
    expect(assetBlobMocks.deleteAssetBlob).toHaveBeenCalledWith(env, 'asset/batch-generation')
  })

  it('keeps legacy writes compatible while incrementing the server revision', async () => {
    const env = await makeEnv()
    const created = await saveDraft(env, createRequest('notes/legacy', '# Base'))
    const saved = await saveDraft(env, createRequest('notes/legacy', '# Legacy client'), created.id)

    expect(saved.revision).toBe(2)
    expect(saved.markdown).toBe('# Legacy client')
  })

  it('detects a legacy write when a revision-aware client next saves', async () => {
    const env = await makeEnv()
    const created = await saveDraft(env, createRequest('notes/mixed-clients', '# Base'))
    const legacyWrite = await saveDraft(env, createRequest('notes/mixed-clients', '# Legacy edit'), created.id)

    expect(legacyWrite.revision).toBe(2)
    await expect(saveDraft(env, createRequest('notes/mixed-clients', '# Stale new client', created.revision), created.id))
      .rejects.toMatchObject({ code: 'REVISION_MISMATCH', latestDraft: legacyWrite })
    const currentWrite = await saveDraft(env, createRequest('notes/mixed-clients', '# Current new client', legacyWrite.revision), created.id)
    expect(currentWrite).toMatchObject({ revision: 3, markdown: '# Current new client' })
  })

  it('adopts an image-upload placeholder once without replacing existing content', async () => {
    const env = await makeEnv()
    await listDrafts(env)
    const database = env.BLOG_ADMIN_DB!
    const now = '2026-01-01T00:00:00.000Z'
    await database.prepare('INSERT INTO drafts (id, relative_id, title, markdown, created_at, updated_at, is_placeholder) VALUES (?1, ?2, ?3, ?4, ?5, ?5, 1)')
      .bind('notes/image', 'notes/image', '', '', now).run()
    await database.prepare(`INSERT INTO draft_assets
      (id, draft_id, relative_id, r2_key, filename, content_type, size, markdown_path, final_repo_path, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`)
      .bind('asset-1', 'notes/image', 'notes/image', 'asset/key', 'image.png', 'image/png', 4, 'image.png', 'source/image.png', now).run()

    const adopted = await saveDraft(env, createRequest('notes/image', '# Image draft'))
    expect(adopted).toMatchObject({ id: 'notes/image', markdown: '# Image draft', revision: 2 })
    await expect(saveDraft(env, createRequest('notes/image', '# Another device'))).rejects.toMatchObject({ code: 'DRAFT_EXISTS' })
    expect(await getDraft(env, adopted.id)).toEqual(adopted)
  })

  it('does not adopt a saved blank draft just because it has uploaded assets', async () => {
    const env = await makeEnv()
    const blank = await saveDraft(env, createRequest('notes/blank-with-assets', ''))
    const now = '2026-01-01T00:00:00.000Z'
    await env.BLOG_ADMIN_DB!.prepare(`INSERT INTO draft_assets
      (id, draft_id, relative_id, r2_key, filename, content_type, size, markdown_path, final_repo_path, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`)
      .bind('asset-blank', blank.id, blank.relativeId, 'asset/blank-key', 'image.png', 'image/png', 4, 'image.png', 'source/image.png', now).run()

    await expect(saveDraft(env, createRequest(blank.relativeId, '# Another session')))
      .rejects.toMatchObject({ code: 'DRAFT_EXISTS' })
    expect(await getDraft(env, blank.id)).toEqual(blank)
  })

  it('creates an image placeholder only when the relative ID is unclaimed', async () => {
    const env = await makeEnv()
    const options = {
      postsDir: 'source/_posts',
      relativeId: 'notes/image-placeholder',
      filename: 'image.png',
      contentType: 'image/png',
      body: new Uint8Array([1, 2, 3]).buffer,
    }
    const uploaded = await putDraftAsset(env, options)
    expect(uploaded.asset.draftId).toBe('notes/image-placeholder')
    expect((await getDraft(env, uploaded.asset.draftId))?.revision).toBe(1)

    await expect(putDraftAsset(env, options)).rejects.toMatchObject({ code: 'DRAFT_EXISTS' })
    expect(assetBlobMocks.putAssetBlob).toHaveBeenCalledTimes(1)
  })

  it('removes an empty placeholder when the first image upload fails', async () => {
    const env = await makeEnv()
    assetBlobMocks.putAssetBlob.mockRejectedValueOnce(new Error('blob store unavailable'))
    const options = {
      postsDir: 'source/_posts',
      relativeId: 'notes/retry-image-upload',
      filename: 'image.png',
      contentType: 'image/png',
      body: new Uint8Array([1, 2, 3]).buffer,
    }

    await expect(putDraftAsset(env, options)).rejects.toThrow('blob store unavailable')
    expect(await getDraft(env, 'notes/retry-image-upload')).toBeNull()
    await expect(putDraftAsset(env, options)).resolves.toMatchObject({ asset: { draftId: 'notes/retry-image-upload' } })
  })

  it('does not attach a new-draft upload to an existing saved draft', async () => {
    const env = await makeEnv()
    await saveDraft(env, createRequest('notes/claimed-image', '# Existing'))

    await expect(putDraftAsset(env, {
      postsDir: 'source/_posts',
      relativeId: 'notes/claimed-image',
      filename: 'image.png',
      contentType: 'image/png',
      body: new Uint8Array([1, 2, 3]).buffer,
    })).rejects.toMatchObject({ code: 'DRAFT_EXISTS' })
    expect(assetBlobMocks.putAssetBlob).not.toHaveBeenCalled()
  })

  it('renames a draft and its asset identity atomically under the expected revision', async () => {
    const env = await makeEnv()
    const created = await saveDraft(env, createRequest('notes/before', '# Base'))
    await env.BLOG_ADMIN_DB!.prepare(`INSERT INTO draft_assets
      (id, draft_id, relative_id, r2_key, filename, content_type, size, markdown_path, final_repo_path, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`)
      .bind('asset-2', created.id, created.relativeId, 'asset/key-2', 'image.png', 'image/png', 4, 'image.png', 'source/image.png', created.createdAt).run()

    const renamed = await saveDraft(env, createRequest('notes/after', '# Renamed', created.revision), created.id)
    expect(renamed).toMatchObject({ id: 'notes/after', relativeId: 'notes/after', markdown: '# Renamed', revision: 2 })
    expect(await getDraft(env, created.id)).toBeNull()
    const asset = await env.BLOG_ADMIN_DB!.prepare('SELECT draft_id FROM draft_assets WHERE id = ?1').bind('asset-2').first<{ draft_id: string }>()
    expect(asset?.draft_id).toBe(renamed.id)
  })

  it('rejects a stale rename and a rename whose destination already exists', async () => {
    const env = await makeEnv()
    const source = await saveDraft(env, createRequest('notes/source', '# Source'))
    const target = await saveDraft(env, createRequest('notes/target', '# Target'))

    await expect(saveDraft(env, createRequest('notes/renamed', '# Stale', 99), source.id))
      .rejects.toMatchObject({ code: 'REVISION_MISMATCH' })
    await expect(saveDraft(env, createRequest(target.relativeId, '# Collision', source.revision), source.id))
      .rejects.toMatchObject({ code: 'RELATIVE_ID_EXISTS' })
    expect(await getDraft(env, source.id)).toEqual(source)
    expect(await getDraft(env, target.id)).toEqual(target)
  })

  it('serializes a rename racing an update from the same base revision', async () => {
    const env = await makeEnv()
    const created = await saveDraft(env, createRequest('notes/rename-race', '# Base'))
    const results = await Promise.allSettled([
      saveDraft(env, createRequest('notes/renamed-race', '# Renamed', created.revision), created.id),
      saveDraft(env, createRequest('notes/rename-race', '# Updated', created.revision), created.id),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const drafts = await listDrafts(env)
    expect(drafts).toHaveLength(1)
    expect(['# Renamed', '# Updated']).toContain(drafts[0]?.markdown)
  })

  it('serializes publication against saves and recovers an expired publish lease', async () => {
    const env = await makeEnv()
    const created = await saveDraft(env, createRequest('notes/publish', '# Publish'))
    const started = new Date('2026-01-01T00:00:00.000Z')
    await acquireDraftPublishLock(env, created.id, created.revision!, 'publish-a', started)
    await expect(acquireDraftPublishLock(env, created.id, created.revision!, 'publish-a', started))
      .rejects.toMatchObject({ code: 'DRAFT_BUSY' })
    await renewDraftPublishLock(env, created.id, created.revision!, 'publish-a', created.generationId, new Date(started.getTime() + 1_000))
    await expect(acquireDraftPublishLock(env, created.id, created.revision!, 'publish-b', started))
      .rejects.toMatchObject({ code: 'DRAFT_BUSY' })
    await expect(saveDraft(env, createRequest('notes/publish', '# Concurrent save', created.revision), created.id))
      .rejects.toMatchObject({ code: 'DRAFT_BUSY' })

    const recovered = await acquireDraftPublishLock(env, created.id, created.revision!, 'publish-b', new Date('2026-01-01T00:06:00.000Z'))
    expect(recovered.revision).toBe(created.revision)
    expect(await deleteDraft(env, created.id, created.revision, 'publish-b')).toEqual({ deleted: true })
    expect(await getDraft(env, created.id)).toBeNull()
  })

  it('fences stale publish work after another operation takes an expired lease', async () => {
    const env = await makeEnv()
    const created = await saveDraft(env, createRequest('notes/lease-fence', '# Publish'))
    const started = new Date('2026-01-01T00:00:00.000Z')
    await acquireDraftPublishLock(env, created.id, created.revision!, 'publish-old', started)
    await acquireDraftPublishLock(env, created.id, created.revision!, 'publish-new', new Date(started.getTime() + 6 * 60 * 1000))

    await expect(renewDraftPublishLock(env, created.id, created.revision!, 'publish-old', created.generationId, new Date(started.getTime() + 6 * 60 * 1000)))
      .rejects.toMatchObject({ code: 'DRAFT_BUSY' })
    expect(await getDraft(env, created.id)).toMatchObject({ id: created.id, generationId: created.generationId })
  })

  it('adds revision columns to existing draft tables without dropping records', async () => {
    const env = await makeEnv()
    const sqlite = (env.BLOG_ADMIN_DB as unknown as SqliteD1Database).sqlite
    sqlite.exec(`CREATE TABLE drafts (
      id TEXT PRIMARY KEY, relative_id TEXT NOT NULL UNIQUE, source_relative_id TEXT,
      title TEXT NOT NULL DEFAULT '', markdown TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`)
    sqlite.prepare('INSERT INTO drafts VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('notes/old', 'notes/old', null, 'Old', '# Existing', '2026-01-01', '2026-01-01')

    const drafts = await listDrafts(env)
    expect(drafts).toHaveLength(1)
    expect(drafts[0]).toMatchObject({ id: 'notes/old', markdown: '# Existing', revision: 1 })
    expect((await saveDraft(env, createRequest('notes/old', '# Updated', 1), 'notes/old')).revision).toBe(2)
  })

  it('applies the checked-in revision migration to existing data', async () => {
    const env = await makeEnv()
    const sqlite = (env.BLOG_ADMIN_DB as unknown as SqliteD1Database).sqlite
    sqlite.exec(`CREATE TABLE drafts (
      id TEXT PRIMARY KEY, relative_id TEXT NOT NULL UNIQUE, source_relative_id TEXT,
      title TEXT NOT NULL DEFAULT '', markdown TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`)
    sqlite.prepare('INSERT INTO drafts VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('notes/migrated', 'notes/migrated', null, 'Existing', '# Preserve me', '2026-01-01', '2026-01-01')

    const fsModule = await import('node:fs/promises' as string) as unknown as {
      readFile: (path: URL, encoding: 'utf8') => Promise<string>
    }
    const migration = await fsModule.readFile(new URL('../../../../migrations/0003_add_draft_revision.sql', import.meta.url), 'utf8')
    sqlite.exec(migration)
    const rows = sqlite.prepare('SELECT id, markdown, revision FROM drafts').all() as Array<{ id: string; markdown: string; revision: number }>

    expect(rows).toEqual([{ id: 'notes/migrated', markdown: '# Preserve me', revision: 1 }])
  })

  it('marks only legacy upload placeholders during the additive placeholder migration', async () => {
    const env = await makeEnv()
    const sqlite = (env.BLOG_ADMIN_DB as unknown as SqliteD1Database).sqlite
    sqlite.exec(`CREATE TABLE drafts (
      id TEXT PRIMARY KEY, relative_id TEXT NOT NULL UNIQUE, source_relative_id TEXT,
      title TEXT NOT NULL DEFAULT '', markdown TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`)
    sqlite.exec(`CREATE TABLE draft_assets (
      id TEXT PRIMARY KEY, draft_id TEXT NOT NULL, relative_id TEXT NOT NULL, r2_key TEXT NOT NULL UNIQUE,
      filename TEXT NOT NULL, content_type TEXT NOT NULL, size INTEGER NOT NULL, markdown_path TEXT NOT NULL,
      final_repo_path TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`)
    sqlite.exec('ALTER TABLE drafts ADD COLUMN revision INTEGER NOT NULL DEFAULT 1')
    sqlite.prepare('INSERT INTO drafts VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('notes/legacy-placeholder', 'notes/legacy-placeholder', null, '', '', '2026-01-01', '2026-01-01', 1)
    sqlite.prepare('INSERT INTO drafts VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('notes/legitimate-empty', 'notes/legitimate-empty', null, '', '', '2026-01-01', '2026-01-01', 1)
    sqlite.prepare(`INSERT INTO draft_assets VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('asset-legacy', 'notes/legacy-placeholder', 'notes/legacy-placeholder', 'asset/legacy', 'image.png', 'image/png', 4, 'image.png', 'source/image.png', '2026-01-01', '2026-01-01')

    const drafts = await listDrafts(env)
    expect(drafts).toHaveLength(2)
    const columns = sqlite.prepare('SELECT id, is_placeholder FROM drafts ORDER BY id').all() as Array<{ id: string; is_placeholder: number }>
    expect(columns).toEqual([
      { id: 'notes/legacy-placeholder', is_placeholder: 1 },
      { id: 'notes/legitimate-empty', is_placeholder: 0 },
    ])
  })

  it('runs the checked-in placeholder migration without dropping old draft data', async () => {
    const env = await makeEnv()
    const sqlite = (env.BLOG_ADMIN_DB as unknown as SqliteD1Database).sqlite
    sqlite.exec(`CREATE TABLE drafts (
      id TEXT PRIMARY KEY, relative_id TEXT NOT NULL UNIQUE, source_relative_id TEXT,
      title TEXT NOT NULL DEFAULT '', markdown TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    )`)
    sqlite.exec(`CREATE TABLE draft_assets (
      id TEXT PRIMARY KEY, draft_id TEXT NOT NULL, relative_id TEXT NOT NULL, r2_key TEXT NOT NULL UNIQUE,
      filename TEXT NOT NULL, content_type TEXT NOT NULL, size INTEGER NOT NULL, markdown_path TEXT NOT NULL,
      final_repo_path TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`)
    sqlite.prepare('INSERT INTO drafts VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('notes/migrated-placeholder', 'notes/migrated-placeholder', null, '', '', '2026-01-01', '2026-01-01', 1)
    sqlite.prepare('INSERT INTO draft_assets VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('asset-migrated', 'notes/migrated-placeholder', 'notes/migrated-placeholder', 'asset/migrated', 'image.png', 'image/png', 4, 'image.png', 'source/image.png', '2026-01-01', '2026-01-01')

    const fsModule = await import('node:fs/promises' as string) as unknown as {
      readFile: (path: URL, encoding: 'utf8') => Promise<string>
    }
    sqlite.exec(await fsModule.readFile(new URL('../../../../migrations/0004_add_draft_placeholder_marker.sql', import.meta.url), 'utf8'))

    const row = sqlite.prepare('SELECT id, markdown, is_placeholder FROM drafts').get() as { id: string; markdown: string; is_placeholder: number }
    expect(row).toEqual({ id: 'notes/migrated-placeholder', markdown: '', is_placeholder: 1 })
  })
})
