import type { WorkerEnv } from '../../env'
import { ensureD1Schema } from './d1Schema'

export type PublishOperationRecord = {
  operationId: string
  operationKind: string
  documentId: string
  generationId: string
  expectedRevision: number
  relativeId: string
  assetFingerprint: string
  binding: string
  status: 'pending' | 'committed'
  commitSha?: string
  markdownSha?: string
  stagedDraftGenerationId?: string
  stagedDraftRevision?: number
  stagedAssetSnapshot?: string
}

type PublishOperationRow = {
  operation_id: string
  operation_kind: string
  document_id: string
  generation_id: string
  expected_revision: number
  relative_id: string
  asset_fingerprint: string
  binding: string
  status: 'pending' | 'committed'
  commit_sha?: string | null
  markdown_sha?: string | null
  staged_draft_generation_id?: string | null
  staged_draft_revision?: number | null
  staged_asset_snapshot?: string | null
}

export class OperationIdReuseError extends Error {
  constructor() {
    super('Publish operation ID is already bound to a different document version')
    this.name = 'OperationIdReuseError'
  }
}

const db = (env: WorkerEnv) => {
  if (!env.BLOG_ADMIN_DB) throw new Error('BLOG_ADMIN_DB binding is not configured')
  return env.BLOG_ADMIN_DB
}

function toRecord(row: PublishOperationRow): PublishOperationRecord {
  return {
    operationId: row.operation_id,
    operationKind: row.operation_kind,
    documentId: row.document_id,
    generationId: row.generation_id,
    expectedRevision: Number(row.expected_revision),
    relativeId: row.relative_id,
    assetFingerprint: row.asset_fingerprint,
    binding: row.binding,
    status: row.status,
    commitSha: row.commit_sha ?? undefined,
    markdownSha: row.markdown_sha ?? undefined,
    stagedDraftGenerationId: row.staged_draft_generation_id ?? undefined,
    stagedDraftRevision: row.staged_draft_revision == null ? undefined : Number(row.staged_draft_revision),
    stagedAssetSnapshot: row.staged_asset_snapshot ?? undefined,
  }
}

export async function getPublishOperation(env: WorkerEnv, operationId: string): Promise<PublishOperationRecord | null> {
  await ensureD1Schema(env)
  const row = await db(env).prepare(`SELECT operation_id, operation_kind, document_id, generation_id, expected_revision, relative_id, asset_fingerprint, binding, status, commit_sha, markdown_sha,
      staged_draft_generation_id, staged_draft_revision, staged_asset_snapshot
    FROM publish_operations WHERE operation_id = ?1`).bind(operationId).first<PublishOperationRow>()
  return row ? toRecord(row) : null
}

export async function registerPublishOperation(env: WorkerEnv, operation: Omit<PublishOperationRecord, 'status' | 'commitSha'>): Promise<PublishOperationRecord> {
  await ensureD1Schema(env)
  const now = new Date().toISOString()
  await db(env).prepare(`INSERT INTO publish_operations
      (operation_id, operation_kind, document_id, generation_id, expected_revision, relative_id, asset_fingerprint, binding, status, commit_sha,
       staged_draft_generation_id, staged_draft_revision, staged_asset_snapshot, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'pending', NULL, ?9, ?10, ?11, ?12, ?12)
    ON CONFLICT(operation_id) DO NOTHING`)
    .bind(operation.operationId, operation.operationKind, operation.documentId, operation.generationId, operation.expectedRevision, operation.relativeId, operation.assetFingerprint, operation.binding,
      operation.stagedDraftGenerationId ?? null, operation.stagedDraftRevision ?? null, operation.stagedAssetSnapshot ?? null, now)
    .run()
  const current = await getPublishOperation(env, operation.operationId)
  if (!current) throw new Error('Could not register publish operation')
  if (current.operationKind !== operation.operationKind
    || current.documentId !== operation.documentId
    || current.generationId !== operation.generationId
    || current.expectedRevision !== operation.expectedRevision
    || current.relativeId !== operation.relativeId
    || current.assetFingerprint !== operation.assetFingerprint
    || current.stagedDraftGenerationId !== operation.stagedDraftGenerationId
    || current.stagedDraftRevision !== operation.stagedDraftRevision
    || current.stagedAssetSnapshot !== operation.stagedAssetSnapshot
    || current.binding !== operation.binding) throw new OperationIdReuseError()
  return current
}

export async function completePublishOperation(env: WorkerEnv, operationId: string, binding: string, commitSha: string, markdownSha?: string): Promise<void> {
  await ensureD1Schema(env)
  const result = await db(env).prepare(`UPDATE publish_operations SET status = 'committed', commit_sha = ?1, markdown_sha = COALESCE(?2, markdown_sha), updated_at = ?3
    WHERE operation_id = ?4 AND binding = ?5 AND (status = 'pending' OR commit_sha = ?1)`)
    .bind(commitSha, markdownSha ?? null, new Date().toISOString(), operationId, binding)
    .run()
  if ((result.meta?.changes ?? 0) === 0) throw new OperationIdReuseError()
}
