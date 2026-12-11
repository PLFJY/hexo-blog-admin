import type { BatchDraftsRequest, BatchDraftsResponse, DraftListResponse, PublishDraftRequest, PublishDraftResponse, SaveDraftRequest } from '../../shared/draftTypes'
import { ensureFrontMatterDate, extractFrontMatterTitle } from '../../shared/frontMatter'
import { replaceMarkdownImagePathPrefix } from '../../shared/markdownAssets'
import type { WorkerEnv } from '../env'
import { buildPostAssetPaths, buildPostPaths } from '../../features/posts/postPathUtils'
import { hasSharedAssetDir, resolveAssetLayout } from '../services/assets/assetLayout'
import { getDraftAsset, getDraftAssetManifest } from '../services/d1/d1DraftAssets'
import { createBatchCommit, findCommitByOperationId, findFileBlobShaInCommit, GitHubFileConflictError } from '../services/github/githubGitCommit'
import { getGitHubFile, getGitHubFileBase64 } from '../services/github/githubContent'
import { getAdminIndex } from '../services/indexer/adminIndex'
import { getPostSourceAssets } from '../services/indexer/postAssetIndex'
import { acquireDraftPublishLock, deleteDraft, deleteDrafts, DraftConflictError, DraftNotFoundError, getDraft, isValidRelativeId, listDrafts, releaseDraftPublishLock, renewDraftPublishLock, saveDraft } from '../services/d1/d1Drafts'
import { completePublishOperation, getPublishOperation, OperationIdReuseError, registerPublishOperation } from '../services/d1/d1PublishOperations'
import { createAssetFingerprint, createPublishBinding } from '../../shared/publishBinding'
import { requireConfig } from '../utils/config'
import { assertSafeImageFilename, assertSafeRepoPath } from '../utils/pathSafety'
import { json } from '../utils/response'
import { readJson, stringValue, nonempty, optional, revision, assertInput, arrayOf, objectOf, oneOf } from '../utils/input'

const saveDraftFields = {
  relativeId: nonempty, sourceRelativeId: optional(stringValue), sourceRevision: optional(stringValue),
  title: optional(stringValue), markdown: stringValue, expectedRevision: optional(revision), expectedGenerationId: optional(nonempty),
}
const publishDraftFields = {
  draftId: nonempty, expectedRevision: optional(revision), expectedGenerationId: optional(nonempty),
  assetFingerprint: optional(nonempty), operationBinding: optional(nonempty), operationId: optional(nonempty),
  relativeId: optional(nonempty), message: optional(stringValue), branch: optional(nonempty),
}
const replaceMarkdownAssetPrefix = (markdown: string, oldRelativeId: string, newRelativeId: string) => {
  const oldSlug = buildPostPaths({ postsDir: '', relativeId: oldRelativeId }).postSlug
  const newSlug = buildPostPaths({ postsDir: '', relativeId: newRelativeId }).postSlug
  if (!oldSlug || !newSlug || oldSlug === newSlug) return markdown
  return replaceMarkdownImagePathPrefix(markdown, `${oldSlug}/`, `${newSlug}/`)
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
  const body = await readJson<Partial<BatchDraftsRequest>>(request, {
    action: oneOf('delete'), drafts: optional(arrayOf(objectOf({ id: nonempty, expectedRevision: revision, expectedGenerationId: nonempty }))),
    draftIds: optional(arrayOf(objectOf({ id: nonempty, expectedRevision: revision, expectedGenerationId: nonempty }))),
  })
  const entries = Array.isArray(body.drafts)
    ? body.drafts
    : Array.isArray(body.draftIds)
      ? body.draftIds
      : undefined
  if (!entries || entries.length === 0 || entries.some((entry) => typeof entry !== 'object'
    || entry === null || typeof entry.id !== 'string' || !Number.isSafeInteger(entry.expectedRevision)
    || entry.expectedRevision < 1 || typeof entry.expectedGenerationId !== 'string' || !entry.expectedGenerationId)) {
    return json({ error: 'BAD_REQUEST', message: 'drafts must contain ids, expected revisions, and generation ids' }, { status: 400 })
  }
  if (body.action !== 'delete') {
    return json({ error: 'BAD_REQUEST', message: 'Unsupported draft batch action' }, { status: 400 })
  }

  try {
    const result = await deleteDrafts(env, entries as Array<{ id: string; expectedRevision: number; expectedGenerationId: string }>)
    const response: BatchDraftsResponse = result
    return json(response)
  } catch (error) {
    const response = draftMutationError(error)
    if (response) return response
    throw error
  }
}

export async function handleCreateDraft(env: WorkerEnv, request: Request): Promise<Response> {
  const body = await readJson<SaveDraftRequest>(request, saveDraftFields)
    assertInput(!body.sourceRelativeId || isValidRelativeId(body.sourceRelativeId))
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
    const body = await readJson<SaveDraftRequest>(request, saveDraftFields)
    assertInput(!body.sourceRelativeId || isValidRelativeId(body.sourceRelativeId))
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
      ? await readJson<{ expectedRevision?: number; expectedGenerationId?: string }>(request, { expectedRevision: optional(revision), expectedGenerationId: optional(nonempty) })
      : undefined
    try {
      return json(await deleteDraft(env, id, body?.expectedRevision, undefined, body?.expectedGenerationId))
    } catch (error) {
      const response = draftMutationError(error)
      if (response) return response
      throw error
    }
  }

  return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
}

export async function handlePublishDraft(env: WorkerEnv, request: Request): Promise<Response> {
  const body = await readJson<PublishDraftRequest>(request, publishDraftFields)
  assertInput(!body.relativeId || isValidRelativeId(body.relativeId))
  const operationId = typeof body.operationId === 'string' && body.operationId.length > 0 ? body.operationId : crypto.randomUUID()
  if (!body.draftId) return json({ error: 'BAD_REQUEST', message: 'draftId is required' }, { status: 400 })
  const config = requireConfig(env)
  const branch = body.branch || config.GITHUB_BRANCH
  const knownOperation = await getPublishOperation(env, operationId)
  const requestedRevision = body.expectedRevision ?? knownOperation?.expectedRevision
  const requestedRelativeId = body.relativeId ?? knownOperation?.relativeId
  if (knownOperation && (knownOperation.operationKind !== 'draft'
    || knownOperation.documentId !== body.draftId
    || knownOperation.generationId !== (body.expectedGenerationId ?? knownOperation.generationId)
    || knownOperation.expectedRevision !== (requestedRevision ?? knownOperation.expectedRevision)
    || knownOperation.relativeId !== (requestedRelativeId ?? knownOperation.relativeId)
    || (body.operationBinding && body.operationBinding !== knownOperation.binding))) {
    return json({ error: 'CONFLICT', code: 'OPERATION_ID_REUSED', message: 'This publish operation ID belongs to a different draft version' }, { status: 409 })
  }

  const priorCommitSha = knownOperation?.commitSha
    ?? (knownOperation ? await findCommitByOperationId(env, branch, operationId, knownOperation.binding) : undefined)
  if (priorCommitSha && knownOperation) {
    const priorMarkdownSha = knownOperation.markdownSha ?? await findFileBlobShaInCommit(env, priorCommitSha, buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: knownOperation.relativeId }).postPath)
    if (knownOperation.status !== 'committed' || (!knownOperation.markdownSha && priorMarkdownSha)) await completePublishOperation(env, operationId, knownOperation.binding, priorCommitSha, priorMarkdownSha)
    const current = await getDraft(env, body.draftId)
    let cleanupPending = false
    let draftRetained = false
    if (current) {
      if (current.generationId !== knownOperation.generationId || current.revision !== knownOperation.expectedRevision || current.relativeId !== knownOperation.relativeId) {
        draftRetained = true
      } else {
        try {
          try {
            await renewDraftPublishLock(env, current.id, current.revision, operationId, knownOperation.generationId)
          } catch {
            await acquireDraftPublishLock(env, current.id, current.revision, operationId, new Date(), knownOperation.generationId)
          }
          const manifest = await getDraftAssetManifest(env, current.id, current.relativeId)
          const fingerprint = await createAssetFingerprint(manifest.assets)
          if (fingerprint !== knownOperation.assetFingerprint) {
            draftRetained = true
            await releaseDraftPublishLock(env, current.id, current.revision, operationId)
          } else {
            const cleanup = await deleteDraft(env, current.id, current.revision, operationId, knownOperation.generationId)
            cleanupPending = !cleanup.deleted
          }
        } catch {
          cleanupPending = true
        }
      }
    }
    const response: PublishDraftResponse = {
      commitSha: priorCommitSha,
      relativeId: knownOperation.relativeId,
      cleanupPending,
      draftRetained,
    }
    return json(response)
  }

  const draft = await getDraft(env, body.draftId)
  if (!draft) return json({ error: 'NOT_FOUND', message: 'Draft not found' }, { status: 404 })
  if (body.expectedGenerationId && body.expectedGenerationId !== draft.generationId) {
    return json({ error: 'CONFLICT', code: 'REVISION_MISMATCH', message: 'Draft instance changed before it could be published', latestDraft: draft }, { status: 409 })
  }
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
  if (sourceRelativeId && !draft.sourceRevision) {
    if (!sourcePost) return json({ error: 'CONFLICT', code: 'SOURCE_POST_MISSING', message: `The source post no longer exists: ${sourceRelativeId}` }, { status: 409 })
    const sourcePath = sourcePost.path || buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: sourceRelativeId }).postPath
    const currentSource = await getGitHubFile(env, sourcePath)
    return json({
      error: 'CONFLICT',
      code: 'SOURCE_REVISION_REQUIRED',
      message: 'Review the current source version before using it as this legacy draft’s publish baseline.',
      sourceReview: { relativeId: sourceRelativeId, markdown: currentSource.content, sha: currentSource.sha },
    }, { status: 409 })
  }
  if (sourceRelativeId && !sourcePost) {
    return json({ error: 'CONFLICT', code: 'SOURCE_POST_MISSING', message: `The source post no longer exists: ${sourceRelativeId}` }, { status: 409 })
  }
  const expectedRevision = body.expectedRevision ?? draft.revision
  try {
    await acquireDraftPublishLock(env, draft.id, expectedRevision, operationId, new Date(), draft.generationId)
  } catch (error) {
    const response = draftMutationError(error)
    if (response) return response
    throw error
  }

  let commitStarted = false
  let commitSha: string | undefined
  let markdownSha: string | undefined
  let operationBinding: string | undefined
  let assetFingerprint: string | undefined
  try {
    const lockedDraft = await getDraft(env, draft.id)
    if (!lockedDraft) throw new DraftNotFoundError()
    const markdown = ensureFrontMatterDate(lockedDraft.markdown)
    const sourceAssets = sourcePost && sourceRelativeId ? await getPostSourceAssets(env, sourceRelativeId, index) : []
    const draftManifest = await getDraftAssetManifest(env, lockedDraft.id, lockedDraft.relativeId)
    assetFingerprint = await createAssetFingerprint(draftManifest.assets)
    if (body.assetFingerprint && body.assetFingerprint !== assetFingerprint) {
      await releaseDraftPublishLock(env, draft.id, expectedRevision, operationId)
      return json({ error: 'CONFLICT', code: 'ASSET_REVISION_MISMATCH', message: 'Draft images changed before publishing' }, { status: 409 })
    }
    operationBinding = await createPublishBinding({
      operationKind: 'draft',
      repository: `${env.GITHUB_OWNER ?? ''}/${env.GITHUB_REPO ?? ''}`,
      branch,
      documentId: lockedDraft.id,
      generationId: lockedDraft.generationId,
      revision: lockedDraft.revision,
      relativeId: lockedDraft.relativeId,
      sourceRevision: lockedDraft.sourceRevision,
      markdown: lockedDraft.markdown,
      assetFingerprint,
    })
    if (body.operationBinding && body.operationBinding !== operationBinding) {
      await releaseDraftPublishLock(env, draft.id, expectedRevision, operationId)
      return json({ error: 'CONFLICT', code: 'PUBLISH_VERSION_MISMATCH', message: 'The draft changed after publish confirmation' }, { status: 409 })
    }
    const registered = await registerPublishOperation(env, {
      operationId,
      operationKind: 'draft',
      documentId: lockedDraft.id,
      generationId: lockedDraft.generationId,
      expectedRevision: lockedDraft.revision,
      relativeId: lockedDraft.relativeId,
      assetFingerprint,
      binding: operationBinding,
    })
    if (registered.status === 'committed' && registered.commitSha) {
      commitSha = registered.commitSha
    } else {
      const acceptedCommit = await findCommitByOperationId(env, branch, operationId, operationBinding)
      if (acceptedCommit) {
        markdownSha = await findFileBlobShaInCommit(env, acceptedCommit, paths.postPath)
        await completePublishOperation(env, operationId, operationBinding, acceptedCommit, markdownSha)
        commitSha = acceptedCommit
      }
    }

    if (commitSha) {
      // Recovery found an already accepted commit. Continue only with guarded cleanup.
    } else {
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
    const sourceAssetDetails = sourceRename && !sharedAssetDir
      ? (await Promise.all(sourceAssets.map(async (asset) => {
          const filename = assertSafeImageFilename(asset.filename)
          const assetPaths = buildPostAssetPaths({ postsDir: config.POSTS_DIR, relativeId: lockedDraft.relativeId, filename, ...resolveAssetLayout(env) })
          if (draftAssetPaths.has(assetPaths.finalRepoPath)) return undefined
          const sourcePath = assertSafeRepoPath(env, asset.repoPath)
          const image = await getGitHubFileBase64(env, sourcePath)
          if (!image.sha) throw new Error(`GitHub did not return a file blob SHA for ${sourcePath}`)
          return { file: { path: assetPaths.finalRepoPath, encoding: 'base64' as const, content: image.contentBase64 }, sourcePath, sourceSha: image.sha }
        }))).filter((detail): detail is NonNullable<typeof detail> => Boolean(detail))
      : []
    const sourceAssetFiles = sourceAssetDetails.map((detail) => detail.file)
    const oldSourcePaths = sourceRename && sourcePost
      ? sharedAssetDir
        ? [sourcePost.path || buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: sourceRelativeId! }).postPath]
        : [sourcePost.path || buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: sourceRelativeId! }).postPath, ...sourceAssets.map((asset) => assertSafeRepoPath(env, asset.repoPath))]
      : []

    await renewDraftPublishLock(env, draft.id, expectedRevision, operationId, lockedDraft.generationId)
    commitStarted = true
    const commit = await createBatchCommit(env, {
      branch,
      operationId,
      operationBinding,
      message: body.message || (sourceRename ? `Rename post ${sourceRelativeId} to ${lockedDraft.relativeId}` : `Publish ${extractFrontMatterTitle(markdown) || lockedDraft.relativeId}`),
      files: [{ path: paths.postPath, encoding: 'utf-8', content: markdown }, ...sourceAssetFiles, ...draftAssetFiles],
      deletions: oldSourcePaths,
      expectedFiles: {
        [paths.postPath]: sourceRelativeId === lockedDraft.relativeId ? lockedDraft.sourceRevision ?? null : null,
        ...(sourceRename && sourcePost && sourceRelativeId
          ? { [sourcePost.path || buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: sourceRelativeId }).postPath]: lockedDraft.sourceRevision ?? null }
          : {}),
        ...Object.fromEntries(sourceAssetDetails.map((asset) => [asset.sourcePath, asset.sourceSha])),
        ...Object.fromEntries(draftAssetFiles.map((asset) => [asset.path, null])),
      },
      beforeRefUpdate: async () => {
        await renewDraftPublishLock(env, draft.id, expectedRevision, operationId, lockedDraft.generationId)
        const latestManifest = await getDraftAssetManifest(env, lockedDraft.id, lockedDraft.relativeId)
        if (await createAssetFingerprint(latestManifest.assets) !== assetFingerprint) {
          throw new DraftConflictError('DRAFT_BUSY', 'Draft images changed before the GitHub commit could be applied', lockedDraft)
        }
      },
    })
    commitSha = commit.commitSha
    markdownSha = commit.fileShas[paths.postPath]
    }
    if (commitSha && operationBinding) await completePublishOperation(env, operationId, operationBinding, commitSha, markdownSha)
  } catch (error) {
    if (error instanceof GitHubFileConflictError) {
      await releaseDraftPublishLock(env, draft.id, expectedRevision, operationId)
      return json({ error: 'CONFLICT', code: 'GITHUB_FILE_CHANGED', message: error.message }, { status: 409 })
    }
    if (error instanceof DraftConflictError) {
      await releaseDraftPublishLock(env, draft.id, expectedRevision, operationId)
      const response = draftMutationError(error)
      if (response) return response
      throw error
    }
    if (error instanceof OperationIdReuseError) {
      await releaseDraftPublishLock(env, draft.id, expectedRevision, operationId)
      return json({ error: 'CONFLICT', code: 'OPERATION_ID_REUSED', message: error.message }, { status: 409 })
    }
    if (error instanceof Error && error.message.startsWith('DRAFT_ASSET_MISSING:')) {
      await releaseDraftPublishLock(env, draft.id, expectedRevision, operationId)
      return json({ error: 'ASSET_MISSING', message: error.message.slice('DRAFT_ASSET_MISSING:'.length) }, { status: 409 })
    }
    if (operationBinding) commitSha = await findCommitByOperationId(env, branch, operationId, operationBinding)
    if (commitSha && operationBinding) {
      markdownSha = await findFileBlobShaInCommit(env, commitSha, paths.postPath)
      await completePublishOperation(env, operationId, operationBinding, commitSha, markdownSha)
    }
    else {
      await releaseDraftPublishLock(env, draft.id, expectedRevision, operationId)
      if (!commitStarted) {
        const response = draftMutationError(error)
        if (response) return response
      }
      throw error
    }
  }

  if (!commitSha) throw new Error('Publish commit result is missing')
  let cleanupPending = false
  let draftRetained = false
  try {
    await renewDraftPublishLock(env, draft.id, expectedRevision, operationId, draft.generationId)
    const latestManifest = await getDraftAssetManifest(env, draft.id, draft.relativeId)
    if (assetFingerprint && await createAssetFingerprint(latestManifest.assets) !== assetFingerprint) {
      draftRetained = true
      await releaseDraftPublishLock(env, draft.id, expectedRevision, operationId)
    } else {
      const cleanup = await deleteDraft(env, draft.id, expectedRevision, operationId, draft.generationId)
      cleanupPending = !cleanup.deleted
    }
  } catch {
    cleanupPending = true
  }
  const response: PublishDraftResponse = { commitSha, relativeId: draft.relativeId, cleanupPending, draftRetained }
  return json(response)
}
