import type { BatchDraftsRequest, BatchDraftsResponse, DraftListResponse, PublishDraftRequest, PublishDraftResponse, SaveDraftRequest } from '../../shared/draftTypes'
import { ensureFrontMatterDate, extractFrontMatterTitle } from '../../shared/frontMatter'
import type { WorkerEnv } from '../env'
import { buildPostAssetPaths, buildPostPaths } from '../../features/posts/postPathUtils'
import { hasSharedAssetDir, resolveAssetLayout } from '../services/assets/assetLayout'
import { getDraftAsset, getDraftAssetManifest } from '../services/d1/d1DraftAssets'
import { createBatchCommit, findCommitByOperationId, GitHubFileConflictError } from '../services/github/githubGitCommit'
import { getGitHubFileBase64 } from '../services/github/githubContent'
import { getAdminIndex } from '../services/indexer/adminIndex'
import { getPostSourceAssets } from '../services/indexer/postAssetIndex'
import { acquireDraftPublishLock, deleteDraft, deleteDrafts, DraftConflictError, DraftNotFoundError, getDraft, isValidRelativeId, listDrafts, releaseDraftPublishLock, saveDraft } from '../services/d1/d1Drafts'
import { requireConfig } from '../utils/config'
import { assertSafeImageFilename, assertSafeRepoPath } from '../utils/pathSafety'
import { json } from '../utils/response'

const replaceMarkdownAssetPrefix = (markdown: string, oldRelativeId: string, newRelativeId: string) => {
  const oldSlug = buildPostPaths({ postsDir: '', relativeId: oldRelativeId }).postSlug
  const newSlug = buildPostPaths({ postsDir: '', relativeId: newRelativeId }).postSlug
  if (!oldSlug || !newSlug || oldSlug === newSlug) return markdown
  return markdown.split(`${oldSlug}/`).join(`${newSlug}/`)
}

const arrayBufferToBase64 = (buffer: ArrayBuffer) => {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

function draftMutationError(error: unknown): Response | undefined {
  if (error instanceof DraftConflictError) {
    return json(
      { error: 'CONFLICT', code: error.code, message: error.message, latestDraft: error.latestDraft },
      { status: 409 },
    )
  }
  if (error instanceof DraftNotFoundError) {
    return json({ error: 'NOT_FOUND', message: error.message }, { status: 404 })
  }
  return undefined
}

export async function handleDrafts(env: WorkerEnv): Promise<Response> {
  const response: DraftListResponse = {
    drafts: await listDrafts(env),
  }

  return json(response)
}

export async function handleBatchDrafts(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = (await request.json()) as Partial<BatchDraftsRequest>
  const entries = Array.isArray(body.drafts)
    ? body.drafts
    : Array.isArray(body.draftIds)
      ? body.draftIds
      : undefined
  if (!entries || entries.length === 0 || entries.some((entry) => typeof entry === 'string'
    ? entry.length === 0
    : typeof entry !== 'object' || entry === null || typeof entry.id !== 'string' || !Number.isSafeInteger(entry.expectedRevision) || entry.expectedRevision < 1)) {
    return json({ error: 'BAD_REQUEST', message: 'drafts must contain draft ids and expected revisions' }, { status: 400 })
  }
  if (body.action !== 'delete') {
    return json({ error: 'BAD_REQUEST', message: 'Unsupported draft batch action' }, { status: 400 })
  }

  try {
    const result = await deleteDrafts(env, entries as Array<string | { id: string; expectedRevision: number }>)
    const response: BatchDraftsResponse = result
    return json(response)
  } catch (error) {
    const response = draftMutationError(error)
    if (response) return response
    throw error
  }
}

export async function handleCreateDraft(env: WorkerEnv, request: Request): Promise<Response> {
  const body = (await request.json()) as SaveDraftRequest
  if (!isValidRelativeId(body.relativeId)) {
    return json({ error: 'BAD_REQUEST', message: 'relativeId is required' }, { status: 400 })
  }
  try {
    return json(await saveDraft(env, { ...body, markdown: ensureFrontMatterDate(body.markdown) }), { status: 201 })
  } catch (error) {
    const response = draftMutationError(error)
    if (response) return response
    throw error
  }
}

export async function handleDraftById(env: WorkerEnv, request: Request, id: string): Promise<Response> {
  if (request.method === 'GET') {
    const draft = await getDraft(env, id)
    return draft ? json(draft) : json({ error: 'NOT_FOUND' }, { status: 404 })
  }

  if (request.method === 'PUT') {
    const body = (await request.json()) as SaveDraftRequest
    if (!isValidRelativeId(body.relativeId)) {
      return json({ error: 'BAD_REQUEST', message: 'relativeId is required' }, { status: 400 })
    }
    const existing = await getDraft(env, id)
    const markdown =
      existing && existing.relativeId !== body.relativeId
        ? replaceMarkdownAssetPrefix(body.markdown, existing.relativeId, body.relativeId)
        : body.markdown
    try {
      const draft = await saveDraft(env, { ...body, markdown }, id, requireConfig(env).POSTS_DIR)
      return json(draft)
    } catch (error) {
      const response = draftMutationError(error)
      if (response) return response
      throw error
    }
  }

  if (request.method === 'DELETE') {
    const body = request.headers.get('content-type')?.includes('application/json')
      ? (await request.json()) as { expectedRevision?: number }
      : undefined
    try {
      return json(await deleteDraft(env, id, body?.expectedRevision))
    } catch (error) {
      const response = draftMutationError(error)
      if (response) return response
      throw error
    }
  }

  return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
}

export async function handlePublishDraft(env: WorkerEnv, request: Request): Promise<Response> {
  const body = (await request.json()) as PublishDraftRequest
  const operationId = typeof body.operationId === 'string' && body.operationId.length > 0 ? body.operationId : crypto.randomUUID()
  const config = requireConfig(env)
  const branch = body.branch || config.GITHUB_BRANCH
  const priorCommitSha = await findCommitByOperationId(env, branch, operationId)
  if (priorCommitSha) {
    const current = await getDraft(env, body.draftId)
    let cleanupPending = false
    let draftRetained = false
    if (current) {
      const expectedRevision = body.expectedRevision ?? current.revision
      if (current.revision !== expectedRevision) {
        // A lease can expire after GitHub accepted the commit. Preserve edits made since then.
        draftRetained = true
      } else {
        try {
          await acquireDraftPublishLock(env, current.id, expectedRevision, operationId, new Date(), true)
          const cleanup = await deleteDraft(env, current.id, expectedRevision, operationId)
          cleanupPending = !cleanup.deleted
        } catch {
          cleanupPending = true
        }
      }
    }
    const response: PublishDraftResponse = {
      commitSha: priorCommitSha,
      relativeId: body.relativeId || current?.relativeId || '',
      cleanupPending,
      draftRetained,
    }
    return json(response)
  }

  const draft = await getDraft(env, body.draftId)
  if (!draft) return json({ error: 'NOT_FOUND', message: 'Draft not found' }, { status: 404 })
  if (body.expectedRevision !== undefined && body.expectedRevision !== draft.revision) {
    return json(
      { error: 'CONFLICT', code: 'REVISION_MISMATCH', message: 'Draft changed before it could be published', latestDraft: draft },
      { status: 409 },
    )
  }
  if (!isValidRelativeId(draft.relativeId)) return json({ error: 'BAD_REQUEST', message: 'relativeId is required' }, { status: 400 })

  const paths = buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: draft.relativeId })
  const sourceRelativeId = draft.sourceRelativeId && isValidRelativeId(draft.sourceRelativeId) ? draft.sourceRelativeId : undefined
  const sourceRename = Boolean(sourceRelativeId && sourceRelativeId !== draft.relativeId)
  const index = await getAdminIndex(env)
  const targetPost = index.posts.find((item) => item.relativeId === draft.relativeId)
  if (targetPost && targetPost.relativeId !== sourceRelativeId) {
    return json({ error: 'CONFLICT', message: `Post relativeId already exists: ${draft.relativeId}` }, { status: 409 })
  }
  const sourcePost = sourceRelativeId ? index.posts.find((item) => item.relativeId === sourceRelativeId) : undefined
  const expectedRevision = body.expectedRevision ?? draft.revision
  try {
    await acquireDraftPublishLock(env, draft.id, expectedRevision, operationId)
  } catch (error) {
    const response = draftMutationError(error)
    if (response) return response
    throw error
  }

  let commitStarted = false
  let commitSha: string | undefined
  try {
    const lockedDraft = await getDraft(env, draft.id)
    if (!lockedDraft) throw new DraftNotFoundError()
    const markdown = ensureFrontMatterDate(lockedDraft.markdown)
    const sourceAssets = sourcePost && sourceRelativeId ? await getPostSourceAssets(env, sourceRelativeId, index) : []
    const draftManifest = await getDraftAssetManifest(env, lockedDraft.id, lockedDraft.relativeId)
    const draftAssetFiles = await Promise.all(draftManifest.assets.map(async (asset) => {
      const object = await getDraftAsset(env, asset.key)
      if (!object) throw new Error(`DRAFT_ASSET_MISSING:${asset.filename}`)
      return {
        path: asset.finalRepoPath,
        encoding: 'base64' as const,
        content: arrayBufferToBase64(await object.arrayBuffer()),
      }
    }))
    const draftAssetPaths = new Set(draftAssetFiles.map((file) => file.path))
    const sharedAssetDir = hasSharedAssetDir(env)
    const sourceAssetFiles = sourceRename && !sharedAssetDir
      ? (await Promise.all(sourceAssets.map(async (asset) => {
          const filename = assertSafeImageFilename(asset.filename)
          const assetPaths = buildPostAssetPaths({ postsDir: config.POSTS_DIR, relativeId: lockedDraft.relativeId, filename, ...resolveAssetLayout(env) })
          if (draftAssetPaths.has(assetPaths.finalRepoPath)) return undefined
          const image = await getGitHubFileBase64(env, assertSafeRepoPath(env, asset.repoPath))
          return { path: assetPaths.finalRepoPath, encoding: 'base64' as const, content: image.contentBase64 }
        }))).filter((file): file is { path: string; encoding: 'base64'; content: string } => Boolean(file))
      : []
    const oldSourcePaths = sourceRename && sourcePost
      ? sharedAssetDir
        ? [sourcePost.path || buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: sourceRelativeId! }).postPath]
        : [sourcePost.path || buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: sourceRelativeId! }).postPath, ...sourceAssets.map((asset) => assertSafeRepoPath(env, asset.repoPath))]
      : []

    commitStarted = true
    const commit = await createBatchCommit(env, {
      branch,
      operationId,
      message: body.message || (sourceRename ? `Rename post ${sourceRelativeId} to ${lockedDraft.relativeId}` : `Publish ${extractFrontMatterTitle(markdown) || lockedDraft.relativeId}`),
      files: [{ path: paths.postPath, encoding: 'utf-8', content: markdown }, ...sourceAssetFiles, ...draftAssetFiles],
      deletions: oldSourcePaths,
    })
    commitSha = commit.commitSha
  } catch (error) {
    if (error instanceof GitHubFileConflictError) {
      await releaseDraftPublishLock(env, draft.id, expectedRevision, operationId)
      return json({ error: 'CONFLICT', code: 'GITHUB_FILE_CHANGED', message: error.message }, { status: 409 })
    }
    if (!commitStarted) {
      await releaseDraftPublishLock(env, draft.id, expectedRevision, operationId)
      if (error instanceof Error && error.message.startsWith('DRAFT_ASSET_MISSING:')) {
        return json({ error: 'ASSET_MISSING', message: error.message.slice('DRAFT_ASSET_MISSING:'.length) }, { status: 409 })
      }
      const response = draftMutationError(error)
      if (response) return response
      throw error
    }
    commitSha = await findCommitByOperationId(env, branch, operationId)
    if (!commitSha) throw error
  }

  if (!commitSha) throw new Error('Publish commit result is missing')
  const cleanupPending = await deleteDraft(env, draft.id, expectedRevision, operationId)
    .then((cleanup) => !cleanup.deleted)
    .catch(() => true)
  const response: PublishDraftResponse = { commitSha, relativeId: draft.relativeId, cleanupPending }
  return json(response)
}
