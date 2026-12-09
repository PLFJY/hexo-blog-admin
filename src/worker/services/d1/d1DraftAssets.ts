import type { DraftAsset, DraftAssetManifest } from '../../../shared/assetTypes'
import type { WorkerEnv } from '../../env'
import { assertSafeImageFilename, assertSafeRelativeId, assertSameImageExtension } from '../../utils/pathSafety'
import { buildPostAssetPaths } from '../assets/assetPath'
import {
  dedupeFilename,
  nextSequentialFilename,
  resolveAssetLayout,
  resolveAssetNaming,
  splitFilename,
} from '../assets/assetLayout'
import { listGitHubDirNames } from '../github/githubContent'
import { AssetNameTakenError, isSharedAssetNameTaken } from '../assets/assetUsage'
import { createDraftId, resolveDraftId } from './draftIds'
import { ensureD1Schema } from './d1Schema'
import { deleteAssetBlob, getAssetBlob, putAssetBlob, type AssetBlob } from '../storage/assetBlobStore'
import { acquireDraftPublishLock, DraftConflictError, DraftNotFoundError, getDraft, releaseDraftPublishLock, renewDraftPublishLock } from './d1Drafts'

type DraftAssetRow = {
  id: string
  draft_id: string
  relative_id: string
  r2_key: string
  filename: string
  content_type: string
  size: number
  markdown_path: string
  final_repo_path: string
  created_at: string
  updated_at: string
}

type PutDraftAssetOptions = {
  postsDir: string
  draftId?: string
  expectedGenerationId?: string
  targetType?: 'draft' | 'source-post'
  relativeId: string
  filename: string
  contentType: string
  body: ArrayBuffer
}

type MoveDraftAssetManifestOptions = {
  draftId: string
  relativeId: string
  postsDir: string
}

const db = (env: WorkerEnv) => {
  if (!env.BLOG_ADMIN_DB) throw new Error('BLOG_ADMIN_DB binding is not configured')
  return env.BLOG_ADMIN_DB
}

const safeRelativePathSegment = (relativeId: string) => assertSafeRelativeId(relativeId)

/** Image names already staged in a shared asset dir (not yet published). */
async function stagedSharedDirNames(env: WorkerEnv, assetDir: string): Promise<string[]> {
  const result = await db(env)
    .prepare('SELECT final_repo_path FROM draft_assets WHERE final_repo_path LIKE ?1')
    .bind(`${assetDir}/%`)
    .all<{ final_repo_path: string }>()
  const prefix = `${assetDir}/`
  return (result.results ?? [])
    .map((row) => row.final_repo_path.slice(prefix.length))
    .filter((name) => name && !name.includes('/'))
}

/**
 * Resolve the final filename inside a shared asset dir so uploads never clobber
 * each other: sequential naming matches a numeric image folder, otherwise the
 * uploaded name is kept and de-duplicated with `-2`, `-3`,` ...`.
 */
async function resolveSharedFilename(env: WorkerEnv, assetDir: string, filename: string): Promise<string> {
  const taken = new Set([...(await listGitHubDirNames(env, assetDir)), ...(await stagedSharedDirNames(env, assetDir))])
  if (resolveAssetNaming(env) === 'sequential') {
    return nextSequentialFilename(taken, splitFilename(filename).ext)
  }
  return dedupeFilename(taken, filename)
}

const nowIso = () => new Date().toISOString()

async function withDraftMutationLock<T>(
  env: WorkerEnv,
  draftId: string,
  action: (operationId: string, draft: NonNullable<Awaited<ReturnType<typeof getDraft>>>) => Promise<T>,
  existingOperationId?: string,
): Promise<T> {
  const draft = await getDraft(env, draftId)
  if (!draft) throw new DraftNotFoundError()
  const operationId = existingOperationId ?? `asset:${crypto.randomUUID()}`
  if (existingOperationId) await renewDraftPublishLock(env, draft.id, draft.revision, operationId, draft.generationId)
  else await acquireDraftPublishLock(env, draft.id, draft.revision, operationId, new Date(), draft.generationId)
  try {
    await renewDraftPublishLock(env, draft.id, draft.revision, operationId, draft.generationId)
    return await action(operationId, draft)
  } finally {
    if (!existingOperationId) await releaseDraftPublishLock(env, draft.id, draft.revision, operationId)
  }
}

export const draftAssetRowToAsset = (row: DraftAssetRow): DraftAsset => ({
  key: row.r2_key,
  draftId: row.draft_id,
  relativeId: row.relative_id,
  filename: row.filename,
  contentType: row.content_type,
  size: row.size,
  createdAt: row.created_at,
  markdownPath: row.markdown_path,
  finalRepoPath: row.final_repo_path,
})

const manifestFromRows = (draftId: string, relativeId: string, rows: DraftAssetRow[]): DraftAssetManifest => ({
  draftId,
  relativeId: rows[0]?.relative_id ?? relativeId,
  assets: rows.map(draftAssetRowToAsset),
  updatedAt: rows.reduce((latest, row) => (row.updated_at > latest ? row.updated_at : latest), rows[0]?.updated_at ?? nowIso()),
})

const putObject = async (env: WorkerEnv, key: string, body: ArrayBuffer, asset: DraftAsset) => {
  await putAssetBlob(env, key, body, asset.contentType)
}

async function getAssetRowByKey(env: WorkerEnv, key: string): Promise<DraftAssetRow | null> {
  return (
    (await db(env)
      .prepare(
        `SELECT id, draft_id, relative_id, r2_key, filename, content_type, size, markdown_path, final_repo_path, created_at, updated_at
         FROM draft_assets
         WHERE r2_key = ?1`,
      )
      .bind(key)
      .first<DraftAssetRow>()) ?? null
  )
}

export async function getDraftAssetManifest(
  env: WorkerEnv,
  draftId: string,
  relativeId = draftId,
): Promise<DraftAssetManifest> {
  const result = await db(env)
    .prepare(
      `SELECT id, draft_id, relative_id, r2_key, filename, content_type, size, markdown_path, final_repo_path, created_at, updated_at
       FROM draft_assets
       WHERE draft_id = ?1
       ORDER BY created_at ASC`,
    )
    .bind(draftId)
    .all<DraftAssetRow>()

  const manifest = manifestFromRows(draftId, relativeId, result.results ?? [])
  const draft = await getDraft(env, draftId)
  return { ...manifest, generationId: draft?.generationId }
}

export async function listDraftAssetManifests(env: WorkerEnv): Promise<DraftAssetManifest[]> {
  const result = await db(env)
    .prepare(
      `SELECT id, draft_id, relative_id, r2_key, filename, content_type, size, markdown_path, final_repo_path, created_at, updated_at
       FROM draft_assets
       ORDER BY updated_at DESC`,
    )
    .all<DraftAssetRow>()

  const groups = new Map<string, DraftAssetRow[]>()
  for (const row of result.results ?? []) {
    groups.set(row.draft_id, [...(groups.get(row.draft_id) ?? []), row])
  }

  return Array.from(groups.entries()).map(([draftId, rows]) => manifestFromRows(draftId, rows[0]?.relative_id ?? draftId, rows))
}

export async function putDraftAsset(env: WorkerEnv, options: PutDraftAssetOptions): Promise<{ asset: DraftAsset; manifest: DraftAssetManifest }> {
  await ensureD1Schema(env)
  const relativeId = assertSafeRelativeId(options.relativeId)
  const requestedDraftId = options.draftId ? resolveDraftId(options.draftId) : ''
  const draftId = requestedDraftId ? assertSafeRelativeId(requestedDraftId) : createDraftId(relativeId)
  const requestedFilename = assertSafeImageFilename(options.filename)
  const layout = resolveAssetLayout(env)
  const filename = layout.assetDir
    ? await resolveSharedFilename(env, layout.assetDir, requestedFilename)
    : requestedFilename
  const key = `draft-assets/${safeRelativePathSegment(draftId)}/${crypto.randomUUID()}-${filename}`
  const paths = buildPostAssetPaths({
    postsDir: options.postsDir,
    relativeId,
    filename,
    ...layout,
  })
  const now = nowIso()
  const database = db(env)
  const targetType = options.targetType ?? (requestedDraftId ? 'source-post' : 'draft')
  const currentDraft = requestedDraftId ? await getDraft(env, draftId) : null
  if (requestedDraftId && targetType === 'draft' && !currentDraft) throw new DraftNotFoundError()
  if (currentDraft && options.expectedGenerationId && currentDraft.generationId !== options.expectedGenerationId) {
    throw new DraftConflictError('REVISION_MISMATCH', 'Draft instance changed before the image could be uploaded', currentDraft)
  }
  if (!requestedDraftId || (requestedDraftId && !currentDraft && targetType === 'source-post')) {
    const existing = await database.prepare('SELECT 1 AS present FROM drafts WHERE id = ?1 OR relative_id = ?2')
      .bind(draftId, relativeId)
      .first<{ present: number }>()
    if (existing && !currentDraft) throw new DraftConflictError('DRAFT_EXISTS', `A draft already exists for ${relativeId}`)
  }
  let ownsPlaceholder = false
  if (!currentDraft) {
    const placeholder = await database
      .prepare(
        `INSERT INTO drafts (id, generation_id, relative_id, title, markdown, created_at, updated_at, is_placeholder)
         VALUES (?1, ?2, ?3, '', '', ?4, ?4, 1)
         ON CONFLICT(id) DO NOTHING`,
      )
      .bind(draftId, crypto.randomUUID(), relativeId, now)
      .run()
    ownsPlaceholder = (placeholder.meta?.changes ?? 0) > 0
    if (!ownsPlaceholder) throw new DraftConflictError('DRAFT_EXISTS', `A draft already exists for ${relativeId}`)
  }
  // Uploading an image may happen before the user saves the editor, so create a placeholder draft row.
  const asset: DraftAsset = {
    key,
    draftId,
    relativeId,
    filename,
    contentType: options.contentType || 'application/octet-stream',
    size: options.body.byteLength,
    createdAt: now,
    markdownPath: paths.markdownPath,
    finalRepoPath: paths.finalRepoPath,
  }

  try {
    return await withDraftMutationLock(env, draftId, async (operationId, lockedDraft) => {
      const existing = await db(env)
        .prepare(
          `SELECT id, r2_key
           FROM draft_assets
           WHERE draft_id = ?1 AND markdown_path = ?2
           LIMIT 1`,
        )
        .bind(draftId, asset.markdownPath)
        .first<{ id: string; r2_key: string }>()

      // Keep the old object until the D1 manifest points at the uploaded replacement.
      await putObject(env, key, options.body, asset)
      try {
        await renewDraftPublishLock(env, draftId, lockedDraft.revision, operationId, lockedDraft.generationId)
        if (existing) {
          const updated = await db(env)
            .prepare(
              `UPDATE draft_assets
               SET relative_id = ?1,
                   r2_key = ?2,
                   filename = ?3,
                   content_type = ?4,
                   size = ?5,
                   markdown_path = ?6,
                   final_repo_path = ?7,
                   updated_at = ?8
               WHERE id = ?9 AND r2_key = ?10 AND EXISTS (
                 SELECT 1 FROM drafts WHERE id = ?11 AND revision = ?12 AND generation_id = ?13 AND publish_token = ?14
               )`,
            )
            .bind(relativeId, key, filename, asset.contentType, asset.size, asset.markdownPath, asset.finalRepoPath, now, existing.id, existing.r2_key, draftId, lockedDraft.revision, lockedDraft.generationId, operationId)
            .run()
          if ((updated.meta?.changes ?? 0) === 0) throw new Error('Draft asset changed while it was being replaced')
        } else {
          const result = await db(env)
            .prepare(
              `INSERT INTO draft_assets (id, draft_id, relative_id, r2_key, filename, content_type, size, markdown_path, final_repo_path, created_at, updated_at)
               SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11
               WHERE EXISTS (SELECT 1 FROM drafts WHERE id = ?2 AND revision = ?12 AND generation_id = ?13 AND publish_token = ?14)`,
            )
            .bind(crypto.randomUUID(), draftId, relativeId, key, filename, asset.contentType, asset.size, asset.markdownPath, asset.finalRepoPath, now, now, lockedDraft.revision, lockedDraft.generationId, operationId)
            .run()
          if ((result.meta?.changes ?? 0) === 0) throw new DraftConflictError('DRAFT_BUSY', 'Draft lock expired before the image could be added', lockedDraft)
        }
      } catch (error) {
        await deleteAssetBlob(env, key).catch(() => undefined)
        throw error
      }
      if (existing) await deleteAssetBlob(env, existing.r2_key)
      return { asset, manifest: await getDraftAssetManifest(env, draftId, relativeId) }
    })
  } catch (error) {
    if (ownsPlaceholder) {
      await deleteAssetBlob(env, key).catch(() => undefined)
      await database.prepare(`DELETE FROM drafts WHERE id = ?1 AND is_placeholder = 1 AND revision = 1
        AND operation_token IS NULL AND publish_token IS NULL
        AND NOT EXISTS (SELECT 1 FROM draft_assets WHERE draft_id = ?1)`)
        .bind(draftId)
        .run()
    }
    throw error
  }
}

export async function getDraftAsset(env: WorkerEnv, key: string): Promise<AssetBlob | null> {
  return getAssetBlob(env, key)
}

export async function deleteDraftAsset(env: WorkerEnv, key: string): Promise<{ deleted: boolean }> {
  const row = await getAssetRowByKey(env, key)
  if (!row) return { deleted: false }
  return withDraftMutationLock(env, row.draft_id, async (operationId, draft) => {
    const deleted = await db(env).prepare(`DELETE FROM draft_assets WHERE r2_key = ?1 AND draft_id = ?2 AND EXISTS (
      SELECT 1 FROM drafts WHERE id = ?2 AND revision = ?3 AND generation_id = ?4 AND publish_token = ?5
    )`).bind(key, row.draft_id, draft.revision, draft.generationId, operationId).run()
    if ((deleted.meta?.changes ?? 0) === 0) throw new DraftConflictError('DRAFT_BUSY', 'Draft lock expired before the image could be deleted', draft)
    await deleteAssetBlob(env, key)
    return { deleted: true }
  })
}

export async function renameDraftAsset(
  env: WorkerEnv,
  key: string,
  filename: string,
  postsDir: string,
): Promise<{ asset: DraftAsset; manifest: DraftAssetManifest }> {
  const oldRow = await getAssetRowByKey(env, key)
  if (!oldRow) throw new Error('Asset not found')

  return withDraftMutationLock(env, oldRow.draft_id, async (operationId, draft) => {

  const nextFilename = assertSafeImageFilename(filename)
  assertSameImageExtension(oldRow.filename, nextFilename)
  // In a shared dir a rename has to be unique across the whole directory, not
  // just inside this draft, otherwise it can overwrite another post's image.
  if (nextFilename !== oldRow.filename && (await isSharedAssetNameTaken(env, nextFilename))) {
    throw new AssetNameTakenError(nextFilename)
  }
  const relativeId = assertSafeRelativeId(oldRow.relative_id)
  const paths = buildPostAssetPaths({ postsDir, relativeId, filename: nextFilename, ...resolveAssetLayout(env) })
  const duplicate = await db(env)
    .prepare(
      `SELECT id
       FROM draft_assets
       WHERE draft_id = ?1 AND markdown_path = ?2 AND id <> ?3
       LIMIT 1`,
    )
    .bind(oldRow.draft_id, paths.markdownPath, oldRow.id)
    .first<{ id: string }>()
  if (duplicate) throw new Error('Asset filename already exists')

  const now = nowIso()
  const nextAsset: DraftAsset = {
    ...draftAssetRowToAsset(oldRow),
    filename: nextFilename,
    markdownPath: paths.markdownPath,
    finalRepoPath: paths.finalRepoPath,
  }

  await renewDraftPublishLock(env, oldRow.draft_id, draft.revision, operationId, draft.generationId)
  const updated = await db(env)
    .prepare(
      `UPDATE draft_assets
       SET filename = ?1,
           markdown_path = ?2,
           final_repo_path = ?3,
           updated_at = ?4
       WHERE id = ?5 AND EXISTS (
         SELECT 1 FROM drafts WHERE id = ?6 AND revision = ?7 AND generation_id = ?8 AND publish_token = ?9
       )`,
    )
    .bind(nextFilename, paths.markdownPath, paths.finalRepoPath, now, oldRow.id, oldRow.draft_id, draft.revision, draft.generationId, operationId)
    .run()
  if ((updated.meta?.changes ?? 0) === 0) throw new DraftConflictError('DRAFT_BUSY', 'Draft lock expired before the image could be renamed', draft)

  return { asset: nextAsset, manifest: await getDraftAssetManifest(env, oldRow.draft_id, relativeId) }
  })
}

export async function deleteDraftAssets(env: WorkerEnv, options: { keys?: string[]; draftIds?: string[] }): Promise<{ deleted: number }> {
  const keySet = new Set(options.keys ?? [])
  const draftIdSet = new Set(options.draftIds ?? [])
  if (keySet.size === 0 && draftIdSet.size === 0) return { deleted: 0 }

  const conditions: string[] = []
  const values: string[] = []
  if (keySet.size > 0) {
    conditions.push(`r2_key IN (${Array.from(keySet, () => '?').join(', ')})`)
    values.push(...keySet)
  }
  if (draftIdSet.size > 0) {
    conditions.push(`draft_id IN (${Array.from(draftIdSet, () => '?').join(', ')})`)
    values.push(...draftIdSet)
  }

  const rows =
    (
      await db(env)
        .prepare(
          `SELECT id, draft_id, relative_id, r2_key, filename, content_type, size, markdown_path, final_repo_path, created_at, updated_at
           FROM draft_assets
           WHERE ${conditions.join(' OR ')}`,
        )
        .bind(...values)
        .all<DraftAssetRow>()
    ).results ?? []

  const locks: Array<{ draftId: string; revision: number; generationId: string; operationId: string }> = []
  try {
    for (const draftId of Array.from(new Set(rows.map((row) => row.draft_id))).sort()) {
      const draft = await getDraft(env, draftId)
      if (!draft) continue
      const operationId = `asset:${crypto.randomUUID()}`
      await acquireDraftPublishLock(env, draft.id, draft.revision, operationId, new Date(), draft.generationId)
      locks.push({ draftId: draft.id, revision: draft.revision, generationId: draft.generationId, operationId })
    }
    const lockByDraftId = new Map(locks.map((lock) => [lock.draftId, lock]))
    const lockedRows = rows.filter((row) => lockByDraftId.has(row.draft_id))
    const deleteStatements = lockedRows.map((row) => {
      const lock = lockByDraftId.get(row.draft_id)!
      return db(env).prepare(`DELETE FROM draft_assets WHERE id = ?1 AND draft_id = ?2 AND EXISTS (
        SELECT 1 FROM drafts WHERE id = ?2 AND revision = ?3 AND generation_id = ?4 AND publish_token = ?5
      )`).bind(row.id, row.draft_id, lock.revision, lock.generationId, lock.operationId)
    })
    const results = deleteStatements.length ? await db(env).batch(deleteStatements) : []
    const removedRows = lockedRows.filter((_, index) => (results[index]?.meta?.changes ?? 0) > 0)
    await Promise.all(removedRows.map((row) => deleteAssetBlob(env, row.r2_key)))
  } finally {
    await Promise.all(locks.map((lock) => releaseDraftPublishLock(env, lock.draftId, lock.revision, lock.operationId)))
  }

  return { deleted: rows.length }
}

export async function moveDraftAssetManifest(env: WorkerEnv, options: MoveDraftAssetManifestOptions): Promise<DraftAssetManifest> {
  const relativeId = assertSafeRelativeId(options.relativeId)
  return withDraftMutationLock(env, options.draftId, async (operationId, draft) => {
    const manifest = await getDraftAssetManifest(env, options.draftId, relativeId)
    const now = nowIso()

    // R2 keys are stable draft cache identifiers; relativeId changes only update D1 path mapping.
    await Promise.all(
      manifest.assets.map(async (asset) => {
        const filename = assertSafeImageFilename(asset.filename)
        const paths = buildPostAssetPaths({
          postsDir: options.postsDir,
          relativeId,
          filename,
          ...resolveAssetLayout(env),
        })
        await renewDraftPublishLock(env, options.draftId, draft.revision, operationId, draft.generationId)
        const moved = await db(env)
          .prepare(
            `UPDATE draft_assets
             SET relative_id = ?1,
                 markdown_path = ?2,
                 final_repo_path = ?3,
                 updated_at = ?4
             WHERE r2_key = ?5 AND EXISTS (
               SELECT 1 FROM drafts WHERE id = ?6 AND revision = ?7 AND generation_id = ?8 AND publish_token = ?9
             )`,
          )
          .bind(relativeId, paths.markdownPath, paths.finalRepoPath, now, asset.key, options.draftId, draft.revision, draft.generationId, operationId)
          .run()
        if ((moved.meta?.changes ?? 0) === 0) throw new DraftConflictError('DRAFT_BUSY', 'Draft lock expired before its image path could be changed', draft)
      }),
    )

    return getDraftAssetManifest(env, options.draftId, relativeId)
  })
}

export async function deleteDraftAssetManifest(env: WorkerEnv, draftId: string, publishOperationId?: string): Promise<void> {
  return withDraftMutationLock(env, draftId, async (operationId, draft) => {
    const manifest = await getDraftAssetManifest(env, draftId)
    const result = await db(env).prepare(`DELETE FROM draft_assets WHERE draft_id = ?1 AND EXISTS (
      SELECT 1 FROM drafts WHERE id = ?1 AND revision = ?2 AND generation_id = ?3 AND publish_token = ?4
    )`).bind(draftId, draft.revision, draft.generationId, operationId).run()
    if (manifest.assets.length > 0 && (result.meta?.changes ?? 0) === 0) throw new DraftConflictError('DRAFT_BUSY', 'Draft lock expired before image cleanup', draft)
    await Promise.all(manifest.assets.map((asset) => deleteAssetBlob(env, asset.key)))
  }, publishOperationId)
}
