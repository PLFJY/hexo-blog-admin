import { afterEach, describe, expect, it } from 'vitest'
import type { WorkerEnv } from '../../env'
import { acquireDraftPublishLock, deleteDraft, DraftConflictError, DraftNotFoundError, getDraft, listDrafts, saveDraft } from './d1Drafts'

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

const createRequest = (relativeId: string, markdown: string, expectedRevision?: number) => ({
  relativeId,
  title: '',
  markdown,
  expectedRevision,
})

afterEach(() => {
  for (const database of databases.splice(0)) database.close()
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

  it('keeps legacy writes compatible while incrementing the server revision', async () => {
    const env = await makeEnv()
    const created = await saveDraft(env, createRequest('notes/legacy', '# Base'))
    const saved = await saveDraft(env, createRequest('notes/legacy', '# Legacy client'), created.id)

    expect(saved.revision).toBe(2)
    expect(saved.markdown).toBe('# Legacy client')
  })

  it('adopts an image-upload placeholder once without replacing existing content', async () => {
    const env = await makeEnv()
    await listDrafts(env)
    const database = env.BLOG_ADMIN_DB!
    const now = '2026-01-01T00:00:00.000Z'
    await database.prepare('INSERT INTO drafts (id, relative_id, title, markdown, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)')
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

  it('serializes publication against saves and recovers an expired publish lease', async () => {
    const env = await makeEnv()
    const created = await saveDraft(env, createRequest('notes/publish', '# Publish'))
    const started = new Date('2026-01-01T00:00:00.000Z')
    await acquireDraftPublishLock(env, created.id, created.revision!, 'publish-a', started)
    await expect(acquireDraftPublishLock(env, created.id, created.revision!, 'publish-a', started))
      .rejects.toMatchObject({ code: 'DRAFT_BUSY' })
    const resumed = await acquireDraftPublishLock(
      env,
      created.id,
      created.revision!,
      'publish-a',
      new Date(started.getTime() + 1_000),
      true,
    )
    expect(resumed.revision).toBe(created.revision)
    await expect(acquireDraftPublishLock(env, created.id, created.revision!, 'publish-b', started))
      .rejects.toMatchObject({ code: 'DRAFT_BUSY' })
    await expect(saveDraft(env, createRequest('notes/publish', '# Concurrent save', created.revision), created.id))
      .rejects.toMatchObject({ code: 'DRAFT_BUSY' })

    const recovered = await acquireDraftPublishLock(env, created.id, created.revision!, 'publish-b', new Date('2026-01-01T00:06:00.000Z'))
    expect(recovered.revision).toBe(created.revision)
    expect(await deleteDraft(env, created.id, created.revision, 'publish-b')).toEqual({ deleted: true })
    expect(await getDraft(env, created.id)).toBeNull()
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
})
