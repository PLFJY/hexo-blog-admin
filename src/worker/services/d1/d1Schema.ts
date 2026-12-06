import type { WorkerEnv } from '../../env'

const schemaStatements = [
  `CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY,
    relative_id TEXT NOT NULL UNIQUE,
    source_relative_id TEXT,
    source_revision TEXT,
    generation_id TEXT,
    title TEXT NOT NULL DEFAULT '',
    markdown TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    is_placeholder INTEGER NOT NULL DEFAULT 0,
    operation_token TEXT,
    publish_token TEXT,
    publish_started_at TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS idx_drafts_updated_at ON drafts(updated_at)',
  'CREATE INDEX IF NOT EXISTS idx_drafts_relative_id ON drafts(relative_id)',
  `CREATE TABLE IF NOT EXISTS draft_assets (
    id TEXT PRIMARY KEY,
    draft_id TEXT NOT NULL,
    relative_id TEXT NOT NULL,
    r2_key TEXT NOT NULL UNIQUE,
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    markdown_path TEXT NOT NULL,
    final_repo_path TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (draft_id) REFERENCES drafts(id) ON DELETE CASCADE
  )`,
  'CREATE INDEX IF NOT EXISTS idx_draft_assets_draft_id ON draft_assets(draft_id)',
  'CREATE INDEX IF NOT EXISTS idx_draft_assets_relative_id ON draft_assets(relative_id)',
  'CREATE INDEX IF NOT EXISTS idx_draft_assets_updated_at ON draft_assets(updated_at)',
  `CREATE TABLE IF NOT EXISTS publish_operations (
    operation_id TEXT PRIMARY KEY,
    operation_kind TEXT NOT NULL,
    document_id TEXT NOT NULL,
    generation_id TEXT NOT NULL,
    expected_revision INTEGER NOT NULL,
    relative_id TEXT NOT NULL,
    asset_fingerprint TEXT NOT NULL,
    binding TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    commit_sha TEXT,
    markdown_sha TEXT,
    staged_draft_generation_id TEXT,
    staged_draft_revision INTEGER,
    staged_asset_snapshot TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
]

const initialization = new WeakMap<D1Database, Promise<void>>()

async function ensureColumn(env: WorkerEnv, table: string, column: string, definition: string): Promise<void> {
  const info = await env.BLOG_ADMIN_DB!.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>()
  if ((info.results ?? []).some((row) => row.name === column)) return
  try {
    await env.BLOG_ADMIN_DB!.prepare(`ALTER TABLE ${table} ADD COLUMN ${definition}`).run()
  } catch (error) {
    // A different Worker isolate may have completed the same additive migration
    // after our PRAGMA read. Treat it as success only when the column now exists.
    const latest = await env.BLOG_ADMIN_DB!.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>()
    if (!(latest.results ?? []).some((row) => row.name === column)) throw error
  }
}

export async function ensureD1Schema(env: WorkerEnv): Promise<void> {
  if (!env.BLOG_ADMIN_DB) throw new Error('BLOG_ADMIN_DB binding is not configured')
  const database = env.BLOG_ADMIN_DB
  // Share one in-flight schema initialization per isolate so parallel API requests do not race D1.
  let ready = initialization.get(database)
  if (!ready) {
    ready = database.batch(schemaStatements.map((statement) => database.prepare(statement)))
    .then(async () => {
      await ensureColumn(env, 'drafts', 'source_relative_id', 'source_relative_id TEXT')
      await ensureColumn(env, 'drafts', 'source_revision', 'source_revision TEXT')
      await ensureColumn(env, 'drafts', 'generation_id', 'generation_id TEXT')
      await database.prepare("UPDATE drafts SET generation_id = lower(hex(randomblob(16))) WHERE generation_id IS NULL OR generation_id = ''").run()
      await ensureColumn(env, 'drafts', 'revision', 'revision INTEGER NOT NULL DEFAULT 1')
      await ensureColumn(env, 'drafts', 'is_placeholder', 'is_placeholder INTEGER NOT NULL DEFAULT 0')
      // Before placeholders had an explicit marker, only image uploads created
      // empty revision-1 rows with an attached manifest and no source post.
      await database.prepare(`UPDATE drafts SET is_placeholder = 1
        WHERE is_placeholder = 0 AND revision = 1 AND markdown = '' AND title = ''
          AND source_relative_id IS NULL
          AND EXISTS (SELECT 1 FROM draft_assets WHERE draft_assets.draft_id = drafts.id)`).run()
      await ensureColumn(env, 'drafts', 'operation_token', 'operation_token TEXT')
      await ensureColumn(env, 'drafts', 'publish_token', 'publish_token TEXT')
      await ensureColumn(env, 'drafts', 'publish_started_at', 'publish_started_at TEXT')
      await ensureColumn(env, 'publish_operations', 'markdown_sha', 'markdown_sha TEXT')
      await ensureColumn(env, 'publish_operations', 'staged_draft_generation_id', 'staged_draft_generation_id TEXT')
      await ensureColumn(env, 'publish_operations', 'staged_draft_revision', 'staged_draft_revision INTEGER')
      await ensureColumn(env, 'publish_operations', 'staged_asset_snapshot', 'staged_asset_snapshot TEXT')
      await database.prepare('CREATE INDEX IF NOT EXISTS idx_drafts_source_relative_id ON drafts(source_relative_id)').run()
    })
    .then(() => undefined)
    initialization.set(database, ready)
    ready.catch(() => {
      if (initialization.get(database) === ready) initialization.delete(database)
    })
  }
  await ready
}
