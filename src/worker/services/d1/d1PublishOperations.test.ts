import { afterEach, describe, expect, it } from 'vitest'
import type { WorkerEnv } from '../../env'
import { completePublishOperation, getPublishOperation, OperationIdReuseError, registerPublishOperation } from './d1PublishOperations'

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

class TestStatement {
  private values: SqliteValue[] = []
  private readonly database: TestDatabase
  private readonly sql: string
  constructor(database: TestDatabase, sql: string) {
    this.database = database
    this.sql = sql
  }
  bind(...values: SqliteValue[]) { this.values = values; return this }
  async run() {
    const result = this.database.sqlite.prepare(this.sql).run(...this.values)
    return { success: true, meta: { changes: Number(result.changes) } }
  }
  async first<T>() { return (this.database.sqlite.prepare(this.sql).get(...this.values) as T | undefined) ?? null }
  async all<T>() {
    const results = this.database.sqlite.prepare(this.sql).all(...this.values) as T[]
    return { success: true, results, meta: { changes: results.length } }
  }
}

class TestDatabase {
  readonly sqlite: SqliteDatabase
  constructor(sqlite: SqliteDatabase) { this.sqlite = sqlite }
  prepare(sql: string) { return new TestStatement(this, sql) }
  async batch(statements: TestStatement[]) {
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
  close() { this.sqlite.close() }
}

const databases: TestDatabase[] = []

async function createEnv(): Promise<WorkerEnv> {
  const sqliteModule = await import('node:sqlite' as string) as unknown as { DatabaseSync: new (path: string) => SqliteDatabase }
  const database = new TestDatabase(new sqliteModule.DatabaseSync(':memory:'))
  databases.push(database)
  return { BLOG_ADMIN_DB: database as unknown as D1Database }
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close()
})

describe('D1 publish operation bindings', () => {
  it('keeps an operation bound to one exact document version and persists its Markdown blob SHA', async () => {
    const env = await createEnv()
    const operation = {
      operationId: 'publish-operation', operationKind: 'draft', documentId: 'draft-id',
      generationId: 'generation-a', expectedRevision: 2, relativeId: 'notes/article',
      assetFingerprint: 'assets-a', binding: 'binding-a',
      stagedDraftGenerationId: 'staged-generation-a', stagedDraftRevision: 4,
      stagedAssetSnapshot: '[{"key":"asset-a","finalRepoPath":"images/a.png","size":3}]',
    }
    await expect(registerPublishOperation(env, operation)).resolves.toMatchObject({ ...operation, status: 'pending' })
    await expect(registerPublishOperation(env, operation)).resolves.toMatchObject({ ...operation, status: 'pending' })
    await expect(registerPublishOperation(env, { ...operation, binding: 'binding-b' })).rejects.toBeInstanceOf(OperationIdReuseError)
    await expect(registerPublishOperation(env, { ...operation, stagedDraftGenerationId: 'staged-generation-b' })).rejects.toBeInstanceOf(OperationIdReuseError)

    await completePublishOperation(env, operation.operationId, operation.binding, 'commit-a', 'blob-a')
    await expect(getPublishOperation(env, operation.operationId)).resolves.toMatchObject({
      ...operation, status: 'committed', commitSha: 'commit-a', markdownSha: 'blob-a',
    })
  })
})
