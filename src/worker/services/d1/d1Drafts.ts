import type { DraftRecord, SaveDraftRequest } from '../../../shared/draftTypes'
import { extractFrontMatterTitle } from '../../../shared/frontMatter'
import type { WorkerEnv } from '../../env'
import { deleteAssetBlob } from '../storage/assetBlobStore'
import { ensureD1Schema } from './d1Schema'
import { buildPostAssetPaths } from '../assets/assetPath'
import { resolveAssetLayout } from '../assets/assetLayout'
import { createDraftId, isValidRelativeId, normalizeRelativeId, resolveDraftId, visibleDraftId } from './draftIds'

type DraftRow = {
  id: string
  generation_id?: string | null
  relative_id: string
  source_relative_id?: string | null
  source_revision?: string | null
  title: string
  markdown: string
  created_at: string
  updated_at: string
  revision: number
  is_placeholder?: number
  operation_token?: string | null
  publish_token?: string | null
  publish_started_at?: string | null
}

const db = (env: WorkerEnv) => {
  if (!env.BLOG_ADMIN_DB) throw new Error('BLOG_ADMIN_DB binding is not configured')
  return env.BLOG_ADMIN_DB
}

const draftColumns = 'id, generation_id, relative_id, source_relative_id, source_revision, title, markdown, created_at, updated_at, revision, is_placeholder'

export { createDraftId, isValidRelativeId } from './draftIds'

export class DraftConflictError extends Error {
  readonly code: 'REVISION_MISMATCH' | 'DRAFT_EXISTS' | 'RELATIVE_ID_EXISTS' | 'DRAFT_BUSY'
  readonly latestDraft?: DraftRecord

  constructor(
    code: 'REVISION_MISMATCH' | 'DRAFT_EXISTS' | 'RELATIVE_ID_EXISTS' | 'DRAFT_BUSY',
    message: string,
    latestDraft?: DraftRecord,
  ) {
    super(message)
    this.name = 'DraftConflictError'
    this.code = code
    this.latestDraft = latestDraft
  }
}

export class DraftNotFoundError extends Error {
  constructor() {
    super('Draft not found')
    this.name = 'DraftNotFoundError'
  }
}

export const draftRowToRecord = (row: DraftRow): DraftRecord => ({
  id: visibleDraftId(row.id),
  generationId: row.generation_id ?? '',
  relativeId: row.relative_id,
  sourceRelativeId: row.source_relative_id ?? undefined,
  sourceRevision: row.source_revision ?? undefined,
  title: row.title,
  markdown: row.markdown,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  revision: Number(row.revision) || 1,
})

async function getDraftRow(env: WorkerEnv, id: string): Promise<DraftRow | null> {
  const database = db(env)
  const resolvedId = resolveDraftId(id)
  const row = await database
    .prepare(`SELECT ${draftColumns}, operation_token, publish_token, publish_started_at FROM drafts WHERE id = ?1`)
    .bind(resolvedId)
    .first<DraftRow>()
  if (!row) return null
  if (!row.generation_id) {
    const generatedId = crypto.randomUUID()
    await database.prepare('UPDATE drafts SET generation_id = ?1 WHERE id = ?2 AND (generation_id IS NULL OR generation_id = \'\')')
      .bind(generatedId, resolvedId)
      .run()
    return database
      .prepare(`SELECT ${draftColumns}, operation_token, publish_token, publish_started_at FROM drafts WHERE id = ?1`)
      .bind(resolvedId)
      .first<DraftRow>()
  }
  return row
}

async function conflictWithLatest(env: WorkerEnv, id: string, message: string, code: DraftConflictError['code'] = 'REVISION_MISMATCH') {
  const latest = await getDraftRow(env, id)
  if (!latest) throw new DraftNotFoundError()
  throw new DraftConflictError(latest.publish_token ? 'DRAFT_BUSY' : code, message, draftRowToRecord(latest))
}

function validateRevision(revision: number | undefined): void {
  if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1)) {
    throw new Error('expectedRevision must be a positive integer')
  }
}

export async function listDrafts(env: WorkerEnv): Promise<DraftRecord[]> {
  await ensureD1Schema(env)
  const result = await db(env)
    .prepare(`SELECT ${draftColumns} FROM drafts ORDER BY updated_at DESC`)
    .all<DraftRow>()

  return (result.results ?? []).map(draftRowToRecord)
}

export async function getDraft(env: WorkerEnv, id: string): Promise<DraftRecord | null> {
  await ensureD1Schema(env)
  const row = await getDraftRow(env, id)
  return row ? draftRowToRecord(row) : null
}

async function createDraft(env: WorkerEnv, request: SaveDraftRequest, relativeId: string): Promise<DraftRecord> {
  const database = db(env)
  const draftId = createDraftId(relativeId)
  const generationId = crypto.randomUUID()
  const sourceRelativeId = request.sourceRelativeId ? normalizeRelativeId(request.sourceRelativeId) : undefined
  const title = extractFrontMatterTitle(request.markdown)
  const now = new Date().toISOString()

  try {
    const inserted = await database
      .prepare(
        `INSERT INTO drafts (id, generation_id, relative_id, source_relative_id, source_revision, title, markdown, created_at, updated_at, revision, is_placeholder)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, 1, 0)
         ON CONFLICT(id) DO NOTHING`,
      )
      .bind(draftId, generationId, relativeId, sourceRelativeId ?? null, request.sourceRevision ?? null, title, request.markdown, now)
      .run()
    if ((inserted.meta?.changes ?? 0) > 0) {
      const created = await getDraft(env, draftId)
      if (created) return created
    }
  } catch (error) {
    if (!(error instanceof Error) || !error.message.toLowerCase().includes('unique')) throw error
  }

  const existing = await getDraftRow(env, draftId)
  if (!existing) {
    throw new DraftConflictError('RELATIVE_ID_EXISTS', `Draft relativeId already exists: ${relativeId}`)
  }
  const record = draftRowToRecord(existing)
  if (
    existing.relative_id === relativeId && existing.markdown === request.markdown && existing.title === title &&
    (existing.source_relative_id ?? undefined) === sourceRelativeId &&
    (existing.source_revision ?? undefined) === request.sourceRevision
  ) {
    // A retry after an unknown network result is idempotent when the server already has this exact create.
    return record
  }

  const placeholder = await database
    .prepare('SELECT 1 AS present FROM draft_assets WHERE draft_id = ?1 LIMIT 1')
    .bind(draftId)
    .first<{ present: number }>()
  if (Number(existing.is_placeholder) === 1 && existing.markdown === '' && existing.title === '' && placeholder) {
    const updated = await database
      .prepare(
        `UPDATE drafts
         SET source_relative_id = ?1, source_revision = ?2, title = ?3, markdown = ?4, updated_at = ?5, revision = revision + 1, is_placeholder = 0
         WHERE id = ?6 AND generation_id = ?7 AND relative_id = ?8 AND revision = ?9 AND markdown = '' AND title = ''
           AND is_placeholder = 1
           AND operation_token IS NULL AND publish_token IS NULL`,
      )
      .bind(sourceRelativeId ?? null, request.sourceRevision ?? null, title, request.markdown, now, draftId, existing.generation_id, relativeId, existing.revision)
      .run()
    if ((updated.meta?.changes ?? 0) > 0) {
      const adopted = await getDraft(env, draftId)
      if (adopted) return adopted
    }
    await conflictWithLatest(env, draftId, 'Draft placeholder changed while it was being saved')
  }

  throw new DraftConflictError('DRAFT_EXISTS', `A draft already exists for ${relativeId}`, record)
}

export async function saveDraft(env: WorkerEnv, request: SaveDraftRequest, id?: string, postsDir = ''): Promise<DraftRecord> {
  await ensureD1Schema(env)
  validateRevision(request.expectedRevision)
  if (!isValidRelativeId(request.relativeId)) throw new Error('Invalid relativeId')
  if (request.sourceRelativeId && !isValidRelativeId(request.sourceRelativeId)) throw new Error('Invalid sourceRelativeId')

  const relativeId = normalizeRelativeId(request.relativeId)
  const previousDraftId = id ? resolveDraftId(id) : ''
  if (!previousDraftId) return createDraft(env, request, relativeId)

  const existing = await getDraftRow(env, previousDraftId)
  if (!existing) throw new DraftNotFoundError()
  if (request.expectedGenerationId && existing.generation_id !== request.expectedGenerationId) {
    throw new DraftConflictError('REVISION_MISMATCH', 'Draft instance changed before it could be saved', draftRowToRecord(existing))
  }
  const sourceRelativeId = request.sourceRelativeId ? normalizeRelativeId(request.sourceRelativeId) : existing.source_relative_id ?? undefined
  const sourceRevision = request.sourceRevision ?? existing.source_revision ?? undefined
  const title = extractFrontMatterTitle(request.markdown)
  const now = new Date().toISOString()
  const writeRevision = request.expectedRevision ?? Number(existing.revision)
  const draftId = createDraftId(relativeId)

  if (previousDraftId !== draftId) {
    const token = crypto.randomUUID()
    try {
      await acquireDraftPublishLock(env, previousDraftId, writeRevision, token)
      const assetRows = (await db(env)
        .prepare('SELECT id, filename FROM draft_assets WHERE draft_id = ?1')
        .bind(previousDraftId)
        .all<{ id: string; filename: string }>()).results ?? []
      const assetLayout = resolveAssetLayout(env)
      const assetUpdates = assetRows.map((asset) => {
        const paths = buildPostAssetPaths({ postsDir, relativeId, filename: asset.filename, ...assetLayout })
        return db(env)
          .prepare(
            `UPDATE draft_assets
             SET draft_id = ?1, relative_id = ?2, markdown_path = ?3, final_repo_path = ?4, updated_at = ?5
             WHERE id = ?6 AND draft_id = ?7 AND EXISTS (
               SELECT 1 FROM drafts WHERE id = ?1 AND operation_token = ?8
             )`,
          )
          .bind(draftId, relativeId, paths.markdownPath, paths.finalRepoPath, now, asset.id, previousDraftId, token)
      })
      const results = await db(env).batch([
        db(env)
          .prepare(
            `INSERT INTO drafts (id, generation_id, relative_id, source_relative_id, source_revision, title, markdown, created_at, updated_at, revision, is_placeholder, operation_token)
             SELECT ?1, generation_id, ?2, ?3, ?4, ?5, ?6, created_at, ?7, revision + 1, 0, ?8
             FROM drafts source
             WHERE source.id = ?9 AND source.revision = ?10 AND source.operation_token IS NULL AND source.publish_token = ?11
               AND NOT EXISTS (SELECT 1 FROM drafts target WHERE target.id = ?1 OR target.relative_id = ?2)`,
          )
          .bind(draftId, relativeId, sourceRelativeId ?? null, sourceRevision ?? null, title, request.markdown, now, token, previousDraftId, writeRevision, token),
        ...assetUpdates,
        db(env)
          .prepare(
            `DELETE FROM drafts WHERE id = ?1 AND revision = ?2 AND publish_token = ?3
             AND EXISTS (SELECT 1 FROM drafts WHERE id = ?4 AND operation_token = ?5)`,
          )
          .bind(previousDraftId, writeRevision, token, draftId, token),
        db(env).prepare('UPDATE drafts SET operation_token = NULL WHERE id = ?1 AND operation_token = ?2').bind(draftId, token),
      ])
      if ((results[0]?.meta?.changes ?? 0) > 0) {
        const renamed = await getDraft(env, draftId)
        if (renamed) return renamed
      }
    } catch (error) {
      if (!(error instanceof Error) || !error.message.toLowerCase().includes('unique')) throw error
    } finally {
      await releaseDraftPublishLock(env, previousDraftId, writeRevision, token)
    }
    const latest = await getDraftRow(env, previousDraftId)
    if (!latest) throw new DraftNotFoundError()
    const duplicate = await getDraft(env, draftId)
    if (duplicate) throw new DraftConflictError('RELATIVE_ID_EXISTS', `Draft relativeId already exists: ${relativeId}`, duplicate)
    throw new DraftConflictError(latest.publish_token ? 'DRAFT_BUSY' : 'REVISION_MISMATCH', 'Draft changed before it could be renamed', draftRowToRecord(latest))
  }

  const updated = await db(env)
    .prepare(
      `UPDATE drafts
       SET relative_id = ?1, source_relative_id = ?2, source_revision = ?3, title = ?4, markdown = ?5, is_placeholder = 0,
           updated_at = ?6, revision = revision + 1
       WHERE id = ?7 AND generation_id = ?8 AND revision = ?9 AND operation_token IS NULL AND publish_token IS NULL`,
    )
    .bind(relativeId, sourceRelativeId ?? null, sourceRevision ?? null, title, request.markdown, now, previousDraftId, existing.generation_id, writeRevision)
    .run()
  if ((updated.meta?.changes ?? 0) === 0) {
    await conflictWithLatest(env, previousDraftId, 'Draft changed before it could be saved')
  }

  const saved = await getDraft(env, previousDraftId)
  if (!saved) throw new DraftNotFoundError()
  return saved
}

export async function acquireDraftPublishLock(
  env: WorkerEnv,
  id: string,
  expectedRevision: number,
  operationId: string,
  now = new Date(),
  expectedGenerationId?: string,
): Promise<DraftRecord> {
  await ensureD1Schema(env)
  validateRevision(expectedRevision)
  if (!operationId || operationId.length > 128) throw new Error('operationId must be between 1 and 128 characters')
  const draftId = resolveDraftId(id)
  const current = await db(env)
    .prepare(`SELECT ${draftColumns}, publish_token, publish_started_at FROM drafts WHERE id = ?1`)
    .bind(draftId)
    .first<DraftRow>()
  if (!current) throw new DraftNotFoundError()
  if (expectedGenerationId && current.generation_id !== expectedGenerationId) {
    throw new DraftConflictError('REVISION_MISMATCH', 'Draft instance changed before it could be published', draftRowToRecord(current))
  }
  if (Number(current.revision) !== expectedRevision) {
    throw new DraftConflictError('REVISION_MISMATCH', 'Draft changed before it could be published', draftRowToRecord(current))
  }

  const timestamp = now.toISOString()
  const expiredBefore = new Date(now.getTime() - 5 * 60 * 1000).toISOString()
  const lockPredicate = '(publish_token IS NULL OR publish_started_at <= ?5)'
  const result = await db(env)
    .prepare(
      `UPDATE drafts SET publish_token = ?1, publish_started_at = ?2
       WHERE id = ?3 AND (?6 IS NULL OR generation_id = ?6) AND revision = ?4 AND operation_token IS NULL
         AND ${lockPredicate}`,
    )
    .bind(operationId, timestamp, draftId, expectedRevision, expiredBefore, expectedGenerationId ?? null)
    .run()
  if ((result.meta?.changes ?? 0) === 0) {
    const latestRow = await getDraftRow(env, draftId)
    if (!latestRow) throw new DraftNotFoundError()
    const code = latestRow.publish_token ? 'DRAFT_BUSY' : 'REVISION_MISMATCH'
    throw new DraftConflictError(code, code === 'DRAFT_BUSY' ? 'Draft is being published by another operation' : 'Draft changed before it could be published', draftRowToRecord(latestRow))
  }
  const locked = await getDraft(env, draftId)
  if (!locked) throw new DraftNotFoundError()
  return locked
}

export async function acquireSourcePostPublishLock(env: WorkerEnv, relativeId: string, operationId: string): Promise<DraftRecord> {
  await ensureD1Schema(env)
  if (!isValidRelativeId(relativeId)) throw new Error('Invalid source post relativeId')
  const draftId = normalizeRelativeId(relativeId)
  let current = await getDraftRow(env, draftId)
  if (!current) {
    const existingForRelativeId = await db(env).prepare('SELECT id FROM drafts WHERE relative_id = ?1 LIMIT 1')
      .bind(draftId).first<{ id: string }>()
    if (existingForRelativeId) throw new DraftConflictError('DRAFT_EXISTS', `A draft already exists for ${draftId}`)
    const now = new Date().toISOString()
    await db(env).prepare(`INSERT INTO drafts (id, generation_id, relative_id, title, markdown, created_at, updated_at, is_placeholder)
      VALUES (?1, ?2, ?1, '', '', ?3, ?3, 1) ON CONFLICT(id) DO NOTHING`)
      .bind(draftId, crypto.randomUUID(), now).run()
    current = await getDraftRow(env, draftId)
  }
  if (!current || Number(current.is_placeholder) !== 1 || current.relative_id !== draftId) {
    throw new DraftConflictError('DRAFT_EXISTS', `A draft already exists for ${draftId}`, current ? draftRowToRecord(current) : undefined)
  }
  return acquireDraftPublishLock(env, draftId, Number(current.revision), operationId, new Date(), current.generation_id ?? undefined)
}

export async function renewDraftPublishLock(
  env: WorkerEnv,
  id: string,
  expectedRevision: number,
  operationId: string,
  expectedGenerationId: string,
  now = new Date(),
): Promise<void> {
  const result = await db(env)
    .prepare(`UPDATE drafts SET publish_started_at = ?1
      WHERE id = ?2 AND revision = ?3 AND generation_id = ?4 AND operation_token IS NULL AND publish_token = ?5`)
    .bind(now.toISOString(), resolveDraftId(id), expectedRevision, expectedGenerationId, operationId)
    .run()
  if ((result.meta?.changes ?? 0) === 0) {
    const latest = await getDraftRow(env, id)
    if (!latest) throw new DraftNotFoundError()
    throw new DraftConflictError('DRAFT_BUSY', 'The publish lease is no longer owned by this operation', draftRowToRecord(latest))
  }
}

export async function releaseDraftPublishLock(env: WorkerEnv, id: string, expectedRevision: number, operationId: string): Promise<void> {
  await db(env)
    .prepare('UPDATE drafts SET publish_token = NULL, publish_started_at = NULL WHERE id = ?1 AND revision = ?2 AND publish_token = ?3')
    .bind(resolveDraftId(id), expectedRevision, operationId)
    .run()
}

export async function deleteDraft(
  env: WorkerEnv,
  id: string,
  expectedRevision?: number,
  publishOperationId?: string,
  expectedGenerationId?: string,
): Promise<{ deleted: boolean }> {
  await ensureD1Schema(env)
  validateRevision(expectedRevision)
  const draftId = resolveDraftId(id)
  const beforeRow = await getDraftRow(env, draftId)
  if (!beforeRow) return { deleted: false }
  const before = draftRowToRecord(beforeRow)
  if (expectedGenerationId && before.generationId !== expectedGenerationId) {
    throw new DraftConflictError('REVISION_MISMATCH', 'Draft instance changed before it could be deleted', before)
  }
  const revision = expectedRevision ?? before.revision
  const operationId = publishOperationId ?? crypto.randomUUID()
  if (beforeRow.publish_token !== operationId) {
    await acquireDraftPublishLock(env, draftId, revision, operationId, new Date(), expectedGenerationId ?? before.generationId)
  }
  try {
    await renewDraftPublishLock(env, draftId, revision, operationId, expectedGenerationId ?? before.generationId)
    const assetRows = await db(env)
      .prepare('SELECT r2_key FROM draft_assets WHERE draft_id = ?1')
      .bind(draftId)
      .all<{ r2_key: string }>()
    // Keep manifests until their objects are gone so a failed R2 cleanup can be retried safely.
    await Promise.all((assetRows.results ?? []).map((row) => deleteAssetBlob(env, row.r2_key)))
    await renewDraftPublishLock(env, draftId, revision, operationId, expectedGenerationId ?? before.generationId)
    const results = await db(env).batch([
      db(env)
        .prepare(`DELETE FROM draft_assets WHERE draft_id = ?1 AND EXISTS (
          SELECT 1 FROM drafts WHERE id = ?1 AND revision = ?2 AND generation_id = ?4 AND operation_token IS NULL AND publish_token = ?3
        )`)
        .bind(draftId, revision, operationId, expectedGenerationId ?? before.generationId),
      db(env)
        .prepare('DELETE FROM drafts WHERE id = ?1 AND revision = ?2 AND generation_id = ?4 AND operation_token IS NULL AND publish_token = ?3')
        .bind(draftId, revision, operationId, expectedGenerationId ?? before.generationId),
    ])
    if ((results[1]?.meta?.changes ?? 0) === 0) {
      const latest = await getDraftRow(env, draftId)
      if (!latest) return { deleted: false }
      const code = latest.revision !== revision ? 'REVISION_MISMATCH' : latest.publish_token ? 'DRAFT_BUSY' : 'REVISION_MISMATCH'
      throw new DraftConflictError(code, 'Draft changed before it could be deleted', draftRowToRecord(latest))
    }
    return { deleted: true }
  } catch (error) {
    if (!publishOperationId) await releaseDraftPublishLock(env, draftId, revision, operationId)
    throw error
  }
}

export async function deleteDrafts(
  env: WorkerEnv,
  entries: Array<{ id: string; expectedRevision: number; expectedGenerationId: string }>,
): Promise<{ deleted: number; draftIds: string[] }> {
  await ensureD1Schema(env)
  const requested = Array.from(new Map(entries.map((entry) => {
    const id = resolveDraftId(entry.id)
    return [id, entry] as const
  })))
  if (requested.length === 0) return { deleted: 0, draftIds: [] }

  const locks: Array<{ id: string; revision: number; generationId: string; operationId: string }> = []
  try {
    for (const [id, entry] of requested) {
      const current = await getDraft(env, id)
      if (!current) continue
      if (current.revision !== entry.expectedRevision || current.generationId !== entry.expectedGenerationId) {
        throw new DraftConflictError('REVISION_MISMATCH', 'Draft changed before it could be deleted', current)
      }
      const revision = entry.expectedRevision
      const operationId = `delete:${crypto.randomUUID()}`
      await acquireDraftPublishLock(env, id, revision, operationId, new Date(), entry.expectedGenerationId)
      locks.push({ id, revision, generationId: entry.expectedGenerationId, operationId })
    }
    if (locks.length === 0) return { deleted: 0, draftIds: [] }

    const ids = locks.map((lock) => lock.id)
    const placeholders = ids.map(() => '?').join(', ')
    const assetRows = (await db(env)
      .prepare(`SELECT r2_key FROM draft_assets WHERE draft_id IN (${placeholders})`)
      .bind(...ids)
      .all<{ r2_key: string }>()).results ?? []
    const statements = locks.flatMap((lock) => [
      db(env)
        .prepare(`DELETE FROM draft_assets WHERE draft_id = ?1 AND EXISTS (
          SELECT 1 FROM drafts WHERE id = ?1 AND revision = ?2 AND generation_id = ?4 AND publish_token = ?3
        )`)
        .bind(lock.id, lock.revision, lock.operationId, lock.generationId),
      db(env)
        .prepare('DELETE FROM drafts WHERE id = ?1 AND revision = ?2 AND generation_id = ?4 AND publish_token = ?3')
        .bind(lock.id, lock.revision, lock.operationId, lock.generationId),
    ])
    const results = await db(env).batch(statements)
    const deletedIds = locks.filter((_, index) => (results[index * 2 + 1]?.meta?.changes ?? 0) > 0).map((lock) => lock.id)
    if (deletedIds.length !== locks.length) {
      const latest = await getDraft(env, locks.find((lock) => !deletedIds.includes(lock.id))!.id)
      throw new DraftConflictError('REVISION_MISMATCH', 'One or more drafts changed before deletion', latest ?? undefined)
    }
    await Promise.all(assetRows.map((row) => deleteAssetBlob(env, row.r2_key)))
    return { deleted: deletedIds.length, draftIds: deletedIds.map(visibleDraftId) }
  } finally {
    await Promise.all(locks.map((lock) => releaseDraftPublishLock(env, lock.id, lock.revision, lock.operationId)))
  }
}
