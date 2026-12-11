import type { BatchPostsRequest, BatchPostsResponse, PostContentResponse, PublishPostRequest, PublishPostResponse, TogglePostPublishedRequest, TogglePostPublishedResponse } from '../../shared/postTypes'
import type { WorkerEnv } from '../env'
import { buildPostAssetPaths, buildPostPaths } from '../../features/posts/postPathUtils'
import { hasSharedAssetDir, resolveAssetLayout } from '../services/assets/assetLayout'
import { isSharedAssetNameTaken, sharedAssetsSafeToDelete } from '../services/assets/assetUsage'
import { ensureFrontMatterDate, extractFrontMatterTitle, setFrontMatterBoolean } from '../../shared/frontMatter'
import { removeMarkdownImageReferences, replaceMarkdownImagePathPrefix, replaceMarkdownImagePaths } from '../../shared/markdownAssets'
import { getDraftAsset, getDraftAssetManifest } from '../services/d1/d1DraftAssets'
import { getGitHubFile, getGitHubFileBase64 } from '../services/github/githubContent'
import { createBatchCommit, findCommitByOperationId, findFileBlobShaInCommit, GitHubFileConflictError } from '../services/github/githubGitCommit'
import { getAdminIndex } from '../services/indexer/adminIndex'
import { getPostAssetIndex, getPostSourceAssets } from '../services/indexer/postAssetIndex'
import { requireConfig } from '../utils/config'
import { assertSafeImageFilename, assertSafeRelativeId, assertSafeRepoPath, assertSameImageExtension, ImageExtensionChangeError } from '../utils/pathSafety'
import { acquireDraftPublishLock, acquireSourcePostPublishLock, deleteDraft, DraftConflictError, getDraft, releaseDraftPublishLock, renewDraftPublishLock } from '../services/d1/d1Drafts'
import { completePublishOperation, getPublishOperation, OperationIdReuseError, registerPublishOperation } from '../services/d1/d1PublishOperations'
import { createAssetFingerprint, createPublishBinding } from '../../shared/publishBinding'
import { json } from '../utils/response'
import { readJson, nonempty, optional, stringValue, booleanValue, arrayOf, oneOf } from '../utils/input'

type RenamePostAssetRequest = {
  relativeId?: string
  repoPath?: string
  filename?: string
  markdown?: string
  expectedSha?: string
  expectedAssetSha?: string
}

type DeletePostAssetRequest = {
  relativeId?: string
  repoPath?: string
  markdownPath?: string
  markdown?: string
  expectedSha?: string
  expectedAssetSha?: string
}

type RenamePostRequest = {
  relativeId?: string
  newRelativeId?: string
  markdown?: string
  expectedSha?: string
}

type DeletePostRequest = {
  relativeId?: string
  expectedSha?: string
}

type TogglePostPublishedBody = Partial<TogglePostPublishedRequest>

const arrayBufferToBase64 = (buffer: ArrayBuffer) => {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

const unique = <T,>(items: T[]) => Array.from(new Set(items))
const requireBlobSha = (sha: string | undefined, path: string) => {
  if (!sha) throw new Error(`GitHub did not return a file blob SHA for ${path}`)
  return sha
}

export async function handlePostsTree(env: WorkerEnv): Promise<Response> {
  return json(await getAdminIndex(env))
}

const contentTypeFromPath = (repoPath: string) => {
  const ext = repoPath.split('.').at(-1)?.toLowerCase()
  if (ext === 'png') return 'image/png'
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  if (ext === 'gif') return 'image/gif'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'svg') return 'image/svg+xml'
  if (ext === 'avif') return 'image/avif'
  return 'application/octet-stream'
}

export async function handlePostAssetBlob(env: WorkerEnv, request: Request): Promise<Response> {
  const repoPath = new URL(request.url).searchParams.get('repoPath')
  if (!repoPath) return json({ error: 'BAD_REQUEST', message: 'repoPath is required' }, { status: 400 })
  const safeRepoPath = assertSafeRepoPath(env, repoPath)
  const file = await getGitHubFileBase64(env, safeRepoPath)
  const binary = atob(file.contentBase64)
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return new Response(bytes, {
    headers: {
      'content-type': contentTypeFromPath(safeRepoPath),
      'cache-control': 'private, max-age=300',
    },
  })
}

export async function handlePostAssets(env: WorkerEnv, request: Request): Promise<Response> {
  const relativeIdParam = new URL(request.url).searchParams.get('relativeId')
  if (!relativeIdParam) return json({ error: 'BAD_REQUEST', message: 'relativeId is required' }, { status: 400 })
  const relativeId = assertSafeRelativeId(relativeIdParam)
  const response = await getPostAssetIndex(env, relativeId)
  if (!response) return json({ error: 'NOT_FOUND', message: 'Post not found' }, { status: 404 })
  return json(response)
}

export async function handleRenamePostAsset(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = await readJson<RenamePostAssetRequest>(request, { relativeId: nonempty, repoPath: nonempty, filename: nonempty, markdown: optional(stringValue), expectedSha: optional(nonempty), expectedAssetSha: optional(nonempty) })
  if (!body.relativeId || !body.repoPath || !body.filename) {
    return json({ error: 'BAD_REQUEST', message: 'relativeId, repoPath and filename are required' }, { status: 400 })
  }
  const relativeId = assertSafeRelativeId(body.relativeId)
  const oldRepoPath = assertSafeRepoPath(env, body.repoPath)
  const filename = assertSafeImageFilename(body.filename)
  const config = requireConfig(env)
  const index = await getAdminIndex(env)
  const post = index.posts.find((item) => item.relativeId === relativeId)
  if (!post) return json({ error: 'NOT_FOUND', message: 'Post not found' }, { status: 404 })
  const sourceAssets = await getPostSourceAssets(env, relativeId, index)
  const asset = sourceAssets.find((item) => item.repoPath === oldRepoPath)
  if (!asset) return json({ error: 'NOT_FOUND', message: 'Asset not found in admin-index' }, { status: 404 })
  try {
    assertSameImageExtension(asset.filename, filename)
  } catch (error) {
    if (error instanceof ImageExtensionChangeError) {
      return json({ error: 'BAD_REQUEST', message: error.message }, { status: 400 })
    }
    throw error
  }

  const paths = buildPostAssetPaths({ postsDir: config.POSTS_DIR, relativeId, filename, ...resolveAssetLayout(env) })
  const duplicate =
    sourceAssets.some((item) => item.repoPath !== oldRepoPath && (item.repoPath === paths.finalRepoPath || item.markdownPath === paths.markdownPath)) ||
    // Shared dirs are global: the new name must be free for every post and draft.
    (filename !== asset.filename && (await isSharedAssetNameTaken(env, filename)))
  if (duplicate) return json({ error: 'CONFLICT', message: 'Asset filename already exists' }, { status: 409 })

  const [image, postFile] = await Promise.all([getGitHubFileBase64(env, oldRepoPath), getGitHubFile(env, post.path)])
  if (body.expectedAssetSha && body.expectedAssetSha !== image.sha) throw new GitHubFileConflictError(`GitHub file changed: ${oldRepoPath}`)
  const markdown = replaceMarkdownImagePaths(body.markdown ?? postFile.content, asset.markdownPath, paths.markdownPath)
  const commit = await createBatchCommit(env, {
    branch: config.GITHUB_BRANCH,
    message: `Rename asset ${asset.filename} to ${filename}`,
    files: [
      { path: post.path, encoding: 'utf-8', content: markdown },
      { path: paths.finalRepoPath, encoding: 'base64', content: image.contentBase64 },
    ],
    deletions: [oldRepoPath],
    expectedFiles: {
      [post.path]: body.expectedSha ?? requireBlobSha(postFile.sha, post.path),
      [oldRepoPath]: body.expectedAssetSha ?? requireBlobSha(image.sha, oldRepoPath),
      ...(paths.finalRepoPath !== oldRepoPath ? { [paths.finalRepoPath]: null } : {}),
    },
  })

  return json({
    commitSha: commit.commitSha,
    markdownSha: commit.fileShas[post.path],
    markdown,
    asset: {
      filename,
      repoPath: paths.finalRepoPath,
      markdownPath: paths.markdownPath,
      size: asset.size,
    },
  })
}

export async function handleDeletePostAsset(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = await readJson<DeletePostAssetRequest>(request, { relativeId: nonempty, repoPath: nonempty, markdownPath: nonempty, markdown: optional(stringValue), expectedSha: optional(nonempty), expectedAssetSha: optional(nonempty) })
  if (!body.relativeId || !body.repoPath || !body.markdownPath) {
    return json({ error: 'BAD_REQUEST', message: 'relativeId, repoPath and markdownPath are required' }, { status: 400 })
  }
  const relativeId = assertSafeRelativeId(body.relativeId)
  const repoPath = assertSafeRepoPath(env, body.repoPath)
  const config = requireConfig(env)
  const index = await getAdminIndex(env)
  const post = index.posts.find((item) => item.relativeId === relativeId)
  if (!post) return json({ error: 'NOT_FOUND', message: 'Post not found' }, { status: 404 })
  const sourceAssets = await getPostSourceAssets(env, relativeId, index)
  const asset = sourceAssets.find((item) => item.repoPath === repoPath || item.markdownPath === body.markdownPath)
  if (!asset) return json({ error: 'NOT_FOUND', message: 'Asset not found in admin-index' }, { status: 404 })
  const [postFile, image] = await Promise.all([getGitHubFile(env, post.path), getGitHubFileBase64(env, repoPath)])
  if (body.expectedAssetSha && body.expectedAssetSha !== image.sha) {
    throw new GitHubFileConflictError(`GitHub file changed: ${repoPath}`)
  }
  const markdown = removeMarkdownImageReferences(body.markdown ?? postFile.content, asset.markdownPath)
  const commit = await createBatchCommit(env, {
    branch: config.GITHUB_BRANCH,
    message: `Delete asset ${asset.markdownPath}`,
    files: [{ path: post.path, encoding: 'utf-8', content: markdown }],
    deletions: [repoPath],
    expectedFiles: {
      [post.path]: body.expectedSha ?? requireBlobSha(postFile.sha, post.path),
      [repoPath]: body.expectedAssetSha ?? requireBlobSha(image.sha, repoPath),
    },
  })
  return json({ commitSha: commit.commitSha, markdownSha: commit.fileShas[post.path], markdown })
}

export async function handleRenamePost(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = await readJson<RenamePostRequest>(request, { relativeId: nonempty, newRelativeId: nonempty, markdown: optional(stringValue), expectedSha: optional(nonempty) })
  if (!body.relativeId || !body.newRelativeId) {
    return json({ error: 'BAD_REQUEST', message: 'relativeId and newRelativeId are required' }, { status: 400 })
  }
  const relativeId = assertSafeRelativeId(body.relativeId)
  const newRelativeId = assertSafeRelativeId(body.newRelativeId)
  if (relativeId === newRelativeId) return json({ error: 'BAD_REQUEST', message: 'newRelativeId must differ from relativeId' }, { status: 400 })
  const config = requireConfig(env)
  const index = await getAdminIndex(env)
  const post = index.posts.find((item) => item.relativeId === relativeId)
  if (!post) return json({ error: 'NOT_FOUND', message: 'Post not found' }, { status: 404 })
  const sourceAssets = await getPostSourceAssets(env, relativeId, index)

  const oldPaths = buildPostPaths({ postsDir: config.POSTS_DIR, relativeId })
  const newPaths = buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: newRelativeId })
  const sourcePath = post.path || oldPaths.postPath
  const sourceFile = await getGitHubFile(env, sourcePath)
  const currentMarkdown: string = body.markdown ?? sourceFile.content
  // A shared asset dir keeps images independent of the post path, so renaming a
  // post must not move or rewrite them.
  const sharedAssets = hasSharedAssetDir(env)
  const markdown = sharedAssets
    ? currentMarkdown
    : replaceMarkdownImagePathPrefix(currentMarkdown, `${oldPaths.postSlug}/`, `${newPaths.postSlug}/`)
  const sourceAssetFiles = sharedAssets ? [] : await Promise.all(
        sourceAssets.map(async (asset) => {
          const filename = assertSafeImageFilename(asset.filename)
          const sourceAssetPath = assertSafeRepoPath(env, asset.repoPath)
          const image = await getGitHubFileBase64(env, sourceAssetPath)
          const paths = buildPostAssetPaths({ postsDir: config.POSTS_DIR, relativeId: newRelativeId, filename })
          return { file: { path: paths.finalRepoPath, encoding: 'base64' as const, content: image.contentBase64 }, sourcePath: sourceAssetPath, sourceSha: requireBlobSha(image.sha, sourceAssetPath) }
        }),
      )
  const assetFiles = sourceAssetFiles.map((asset) => asset.file)
  const commit = await createBatchCommit(env, {
    branch: config.GITHUB_BRANCH,
    message: `Rename post ${relativeId} to ${newRelativeId}`,
    files: [
      { path: newPaths.postPath, encoding: 'utf-8', content: markdown },
      ...assetFiles,
    ],
    deletions: sharedAssets
      ? [post.path || oldPaths.postPath]
      : [post.path || oldPaths.postPath, ...sourceAssets.map((asset) => assertSafeRepoPath(env, asset.repoPath))],
    expectedFiles: {
      [sourcePath]: body.expectedSha ?? requireBlobSha(sourceFile.sha, sourcePath),
      [newPaths.postPath]: null,
      ...Object.fromEntries(sourceAssetFiles.map((asset) => [asset.sourcePath, asset.sourceSha])),
      ...Object.fromEntries(sourceAssetFiles.map((asset) => [asset.file.path, null])),
    },
  })

  return json({ commitSha: commit.commitSha, markdownSha: commit.fileShas[newPaths.postPath], relativeId: newRelativeId, markdown })
}

export async function handleDeletePost(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = await readJson<DeletePostRequest>(request, { relativeId: nonempty, expectedSha: optional(nonempty) })
  if (!body.relativeId) return json({ error: 'BAD_REQUEST', message: 'relativeId is required' }, { status: 400 })
  const relativeId = assertSafeRelativeId(body.relativeId)
  const config = requireConfig(env)
  const index = await getAdminIndex(env)
  const post = index.posts.find((item) => item.relativeId === relativeId)
  if (!post) return json({ error: 'NOT_FOUND', message: 'Post not found' }, { status: 404 })
  const sourceAssets = await getPostSourceAssets(env, relativeId, index)
  const paths = buildPostPaths({ postsDir: config.POSTS_DIR, relativeId })
  // Shared dirs allow one image to be used by several posts: only delete what
  // nothing else references.
  const deletable = await sharedAssetsSafeToDelete(env, index, sourceAssets, [relativeId])
  const postPath = post.path || paths.postPath
  const currentPost = await getGitHubFile(env, postPath)
  const deletions = [postPath, ...deletable.map((asset) => assertSafeRepoPath(env, asset.repoPath))]
  const commit = await createBatchCommit(env, {
    branch: config.GITHUB_BRANCH,
    message: `Delete post ${relativeId}`,
    files: [],
    deletions,
    expectedFiles: {
      [postPath]: body.expectedSha ?? requireBlobSha(currentPost.sha, postPath),
      ...Object.fromEntries(await Promise.all(deletable.map(async (asset) => {
        const path = assertSafeRepoPath(env, asset.repoPath)
        const image = await getGitHubFileBase64(env, path)
        return [path, requireBlobSha(image.sha, path)] as const
      }))),
    },
  })
  return json({ commitSha: commit.commitSha, relativeId })
}

export async function handleBatchPosts(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = await readJson<Partial<BatchPostsRequest>>(request, { relativeIds: arrayOf(nonempty), action: oneOf('delete', 'published'), published: optional(booleanValue) })
  if (!Array.isArray(body.relativeIds) || body.relativeIds.length === 0 || body.relativeIds.some((id) => typeof id !== 'string')) {
    return json({ error: 'BAD_REQUEST', message: 'relativeIds must be a non-empty array' }, { status: 400 })
  }
  if (body.action !== 'delete' && body.action !== 'published') {
    return json({ error: 'BAD_REQUEST', message: 'Unsupported post batch action' }, { status: 400 })
  }
  if (body.action === 'published' && typeof body.published !== 'boolean') {
    return json({ error: 'BAD_REQUEST', message: 'published is required for this action' }, { status: 400 })
  }

  const relativeIds = unique(body.relativeIds.map((relativeId) => assertSafeRelativeId(relativeId)))
  const config = requireConfig(env)
  const index = await getAdminIndex(env)
  const posts = relativeIds.map((relativeId) => index.posts.find((item) => item.relativeId === relativeId))
  if (posts.some((post) => !post)) {
    const missingIndex = posts.findIndex((post) => !post)
    const missing = relativeIds[missingIndex]
    return json({ error: 'NOT_FOUND', message: `Post not found: ${missing}` }, { status: 404 })
  }
  const resolvedPosts = posts as NonNullable<(typeof posts)[number]>[]

  if (body.action === 'delete') {
    const deletableAssets = await Promise.all(
      resolvedPosts.map(async (post) => {
        const sourceAssets = await getPostSourceAssets(env, post.relativeId, index)
        return await sharedAssetsSafeToDelete(env, index, sourceAssets, relativeIds)
      }),
    )
    const deletions = unique(
      resolvedPosts.map((post, position) => {
        const paths = buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: post.relativeId })
        return [post.path || paths.postPath, ...deletableAssets[position].map((asset) => assertSafeRepoPath(env, asset.repoPath))]
      }).flat(),
    )
    const expectedPosts = Object.fromEntries(await Promise.all(resolvedPosts.map(async (post) => {
      const path = post.path || buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: post.relativeId }).postPath
      const current = await getGitHubFile(env, path)
      return [path, requireBlobSha(current.sha, path)] as const
    })))
    const deletablePaths = unique(deletableAssets.flat().map((asset) => assertSafeRepoPath(env, asset.repoPath)))
    const expectedAssets = Object.fromEntries(await Promise.all(deletablePaths.map(async (path) => {
      const image = await getGitHubFileBase64(env, path)
      return [path, requireBlobSha(image.sha, path)] as const
    })))
    const commit = await createBatchCommit(env, {
      branch: config.GITHUB_BRANCH,
      message: `Delete ${resolvedPosts.length} posts`,
      files: [],
      deletions,
      expectedFiles: { ...expectedPosts, ...expectedAssets },
    })
    const response: BatchPostsResponse = { commitSha: commit.commitSha, relativeIds, action: body.action }
    return json(response)
  }

  const filesWithCurrent = await Promise.all(
    resolvedPosts.map(async (post) => {
      const fallbackPath = buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: post.relativeId }).postPath
      const path = post.path || fallbackPath
      const current = await getGitHubFile(env, path)
      return { path, sha: requireBlobSha(current.sha, path), encoding: 'utf-8' as const, content: setFrontMatterBoolean(current.content, 'published', body.published!) }
    }),
  )
  const files = filesWithCurrent.map(({ path, encoding, content }) => ({ path, encoding, content }))
  const commit = await createBatchCommit(env, {
    branch: config.GITHUB_BRANCH,
    message: `${body.published ? 'Publish' : 'Unpublish'} ${resolvedPosts.length} posts`,
    files,
    expectedFiles: Object.fromEntries(filesWithCurrent.map(({ path, sha }) => [path, sha])),
  })
  const response: BatchPostsResponse = { commitSha: commit.commitSha, relativeIds, action: body.action, published: body.published }
  return json(response)
}

export async function handlePublishPost(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = await readJson<Partial<PublishPostRequest>>(request, { relativeId: nonempty, markdown: stringValue, expectedSha: optional(nonempty), assetFingerprint: optional(nonempty), operationBinding: optional(nonempty), operationId: optional(nonempty), message: optional(stringValue), branch: optional(nonempty) })
  if (!body.relativeId || typeof body.markdown !== 'string') {
    return json({ error: 'BAD_REQUEST', message: 'relativeId and markdown are required' }, { status: 400 })
  }
  if (!body.operationId || !body.assetFingerprint || !body.operationBinding || !body.expectedSha) {
    return json({ error: 'CLIENT_UPDATE_REQUIRED', code: 'CLIENT_UPDATE_REQUIRED', message: 'This editor version cannot safely publish. Update the client and retry; your Markdown remains available in the editor.' }, { status: 409 })
  }
  const relativeId = assertSafeRelativeId(body.relativeId)
  const config = requireConfig(env)
  const index = await getAdminIndex(env)
  const post = index.posts.find((item) => item.relativeId === relativeId)
  if (!post) return json({ error: 'NOT_FOUND', message: 'Post not found' }, { status: 404 })

  const postPath = post.path || buildPostPaths({ postsDir: config.POSTS_DIR, relativeId }).postPath
  const submittedMarkdown = body.markdown
  const markdown = ensureFrontMatterDate(submittedMarkdown)
  const branch = body.branch || config.GITHUB_BRANCH
  const generationId = body.expectedSha
  const operationBinding = await createPublishBinding({
    operationKind: 'source-post', repository: `${env.GITHUB_OWNER ?? ''}/${env.GITHUB_REPO ?? ''}`,
    branch, documentId: relativeId, generationId, revision: 0,
    relativeId, markdown: submittedMarkdown, sourceRevision: body.expectedSha, assetFingerprint: body.assetFingerprint,
  })
  if (body.operationBinding !== operationBinding) return json({ error: 'CONFLICT', code: 'PUBLISH_VERSION_MISMATCH', message: 'The source post changed after publish confirmation' }, { status: 409 })
  const operationId = body.operationId
  const knownOperation = await getPublishOperation(env, operationId)
  if (knownOperation && (knownOperation.operationKind !== 'source-post' || knownOperation.documentId !== relativeId
    || knownOperation.generationId !== generationId || knownOperation.expectedRevision !== 0
    || knownOperation.relativeId !== relativeId || knownOperation.assetFingerprint !== body.assetFingerprint
    || knownOperation.binding !== operationBinding)) {
    return json({ error: 'CONFLICT', code: 'OPERATION_ID_REUSED', message: 'This publish operation ID belongs to a different source version' }, { status: 409 })
  }

  const recoverCommit = async (): Promise<string | undefined> => knownOperation?.commitSha
    ?? (knownOperation ? await findCommitByOperationId(env, branch, operationId, operationBinding) : undefined)
  const priorCommit = await recoverCommit()
  if (priorCommit) {
    const priorMarkdownSha = knownOperation?.markdownSha ?? await findFileBlobShaInCommit(env, priorCommit, postPath)
    if (knownOperation?.status !== 'committed' || (!knownOperation.markdownSha && priorMarkdownSha)) await completePublishOperation(env, operationId, operationBinding, priorCommit, priorMarkdownSha)
    let cleanupPending = true
    const stagedGenerationId = knownOperation?.stagedDraftGenerationId
    const stagedRevision = knownOperation?.stagedDraftRevision
    const stagedSnapshot = knownOperation?.stagedAssetSnapshot
    if (stagedGenerationId && stagedRevision !== undefined && stagedSnapshot) {
      try {
        const snapshotAssets = JSON.parse(stagedSnapshot) as Array<{ key: string; finalRepoPath: string; size: number; contentType?: string }>
        const snapshotFingerprint = await createAssetFingerprint(snapshotAssets)
        if (snapshotFingerprint === body.assetFingerprint) {
          const current = await getDraft(env, relativeId)
          if (!current) {
            // deleteDraft removes every R2 object before deleting its D1 row.
            cleanupPending = false
          } else if (current.generationId === stagedGenerationId && current.revision === stagedRevision) {
            await acquireDraftPublishLock(env, relativeId, stagedRevision, operationId, new Date(), stagedGenerationId)
            const manifest = await getDraftAssetManifest(env, relativeId, relativeId)
            if (await createAssetFingerprint(manifest.assets) === snapshotFingerprint) {
              cleanupPending = !(await deleteDraft(env, relativeId, stagedRevision, operationId, stagedGenerationId)).deleted
            } else {
              await releaseDraftPublishLock(env, relativeId, stagedRevision, operationId)
            }
          }
        }
      } catch {
        cleanupPending = true
      }
    }
    const response: PublishPostResponse = { commitSha: priorCommit, markdownSha: priorMarkdownSha, relativeId, markdown, cleanupPending }
    return json(response)
  }

  let lockedDraft: Awaited<ReturnType<typeof acquireSourcePostPublishLock>>
  try {
    lockedDraft = await acquireSourcePostPublishLock(env, relativeId, operationId)
  } catch (error) {
    if (error instanceof DraftConflictError) {
      const message = error.code === 'DRAFT_EXISTS'
        ? 'A cloud draft already uses this post path. It was left unchanged; open Drafts and publish or rename that draft first.'
        : error.message
      return json({ error: 'CONFLICT', code: error.code, message, latestDraft: error.latestDraft }, { status: 409 })
    }
    throw error
  }
  let commitSha: string | undefined
  let commitFileSha: string | undefined
  let commitStarted = false
  try {
    const currentFile = await getGitHubFile(env, postPath)
    if (currentFile.sha !== body.expectedSha) throw new GitHubFileConflictError(`GitHub file changed: ${postPath}`)
    const draftManifest = await getDraftAssetManifest(env, relativeId, relativeId)
    const assetFingerprint = await createAssetFingerprint(draftManifest.assets)
    if (assetFingerprint !== body.assetFingerprint) {
      await releaseDraftPublishLock(env, relativeId, lockedDraft.revision, operationId)
      return json({ error: 'CONFLICT', code: 'ASSET_REVISION_MISMATCH', message: 'Staged images changed before publishing' }, { status: 409 })
    }
    await registerPublishOperation(env, {
      operationId, operationKind: 'source-post', documentId: relativeId, generationId,
      expectedRevision: 0, relativeId, assetFingerprint, binding: operationBinding,
      stagedDraftGenerationId: lockedDraft.generationId,
      stagedDraftRevision: lockedDraft.revision,
      stagedAssetSnapshot: JSON.stringify(draftManifest.assets.map(({ key, finalRepoPath, size, contentType }) => ({ key, finalRepoPath, size, contentType }))),
    })
    const acceptedCommit = await findCommitByOperationId(env, branch, operationId, operationBinding)
    if (acceptedCommit) {
      commitSha = acceptedCommit
      commitFileSha = await findFileBlobShaInCommit(env, acceptedCommit, postPath)
    } else {
      const draftAssetFiles = await Promise.all(draftManifest.assets.map(async (asset) => {
        const object = await getDraftAsset(env, asset.key)
        if (!object) throw new Error(`DRAFT_ASSET_MISSING:${asset.filename}`)
        return { path: assertSafeRepoPath(env, asset.finalRepoPath), encoding: 'base64' as const, content: arrayBufferToBase64(await object.arrayBuffer()) }
      }))
      commitStarted = true
      const commit = await createBatchCommit(env, {
      branch,
      operationId,
      operationBinding,
      message: body.message || `Publish ${extractFrontMatterTitle(markdown) || relativeId}`,
      files: [
        { path: postPath, encoding: 'utf-8', content: markdown },
        ...draftAssetFiles,
      ],
      deletions: [],
      expectedFiles: {
        [postPath]: body.expectedSha,
        ...Object.fromEntries(draftAssetFiles.map((asset) => [asset.path, null])),
      },
      beforeRefUpdate: async () => {
        await renewDraftPublishLock(env, relativeId, lockedDraft.revision, operationId, lockedDraft.generationId)
        const latestManifest = await getDraftAssetManifest(env, relativeId, relativeId)
        if (await createAssetFingerprint(latestManifest.assets) !== assetFingerprint) {
          throw new DraftConflictError('DRAFT_BUSY', 'Staged images changed before the GitHub commit could be applied', lockedDraft)
        }
      },
      })
      commitSha = commit.commitSha
      commitFileSha = commit.fileShas[postPath]
    }
    if (commitSha) await completePublishOperation(env, operationId, operationBinding, commitSha, commitFileSha)
  } catch (error) {
    if (commitStarted) {
      const recovered = await findCommitByOperationId(env, branch, operationId, operationBinding).catch(() => undefined)
      if (recovered) {
        commitSha = recovered
        commitFileSha = await findFileBlobShaInCommit(env, recovered, postPath)
        await completePublishOperation(env, operationId, operationBinding, recovered, commitFileSha)
      }
    }
    if (!commitSha) await releaseDraftPublishLock(env, relativeId, lockedDraft.revision, operationId)
    if (commitSha) {
      const cleanupPending = await cleanupSourcePublish(env, relativeId, lockedDraft, operationId, body.assetFingerprint)
      const response: PublishPostResponse = { commitSha, markdownSha: commitFileSha, relativeId, markdown, cleanupPending }
      return json(response)
    }
    if (error instanceof GitHubFileConflictError) return json({ error: 'CONFLICT', code: 'GITHUB_FILE_CHANGED', message: error.message }, { status: 409 })
    if (error instanceof DraftConflictError) return json({ error: 'CONFLICT', code: error.code, message: error.message }, { status: 409 })
    if (error instanceof OperationIdReuseError) return json({ error: 'CONFLICT', code: 'OPERATION_ID_REUSED', message: error.message }, { status: 409 })
    if (error instanceof Error && error.message.startsWith('DRAFT_ASSET_MISSING:')) {
      return json({ error: 'ASSET_MISSING', message: error.message.slice('DRAFT_ASSET_MISSING:'.length) }, { status: 409 })
    }
    throw error
  }
  const cleanupPending = await cleanupSourcePublish(env, relativeId, lockedDraft, operationId, body.assetFingerprint)
  const response: PublishPostResponse = {
    commitSha: commitSha!,
    markdownSha: commitFileSha,
    relativeId,
    markdown,
    cleanupPending,
  }
  return json(response)
}

async function cleanupSourcePublish(env: WorkerEnv, relativeId: string, draft: Awaited<ReturnType<typeof acquireSourcePostPublishLock>>, operationId: string, assetFingerprint: string): Promise<boolean> {
  try {
    const latest = await getDraftAssetManifest(env, relativeId, relativeId)
    if (await createAssetFingerprint(latest.assets) !== assetFingerprint) return true
    const cleanup = await deleteDraft(env, relativeId, draft.revision, operationId, draft.generationId)
    return !cleanup.deleted
  } catch {
    return true
  }
}

export async function handleTogglePostPublished(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = await readJson<TogglePostPublishedBody>(request, { relativeId: nonempty, published: booleanValue })
  if (!body.relativeId || typeof body.published !== 'boolean') {
    return json({ error: 'BAD_REQUEST', message: 'relativeId and published are required' }, { status: 400 })
  }
  const relativeId = assertSafeRelativeId(body.relativeId)
  const config = requireConfig(env)
  const index = await getAdminIndex(env)
  const post = index.posts.find((item) => item.relativeId === relativeId)
  if (!post) return json({ error: 'NOT_FOUND', message: 'Post not found' }, { status: 404 })

  const fallbackPath = buildPostPaths({ postsDir: config.POSTS_DIR, relativeId }).postPath
  const path = post.path || fallbackPath
  const currentFile = await getGitHubFile(env, path)
  const currentMarkdown = currentFile.content
  const markdown = setFrontMatterBoolean(currentMarkdown, 'published', body.published)
  const commit = await createBatchCommit(env, {
    branch: config.GITHUB_BRANCH,
    message: `${body.published ? 'Publish' : 'Unpublish'} post ${relativeId}`,
    files: [{ path, encoding: 'utf-8', content: markdown }],
    expectedFiles: currentFile.sha ? { [path]: currentFile.sha } : undefined,
  })

  const response: TogglePostPublishedResponse = {
    commitSha: commit.commitSha,
    markdownSha: commit.fileShas[path],
    relativeId,
    published: body.published,
    markdown,
  }
  return json(response)
}

export async function handlePostContent(env: WorkerEnv, request: Request): Promise<Response> {
  const url = new URL(request.url)
  const relativeId = url.searchParams.get('relativeId')
  if (!relativeId) return json({ error: 'BAD_REQUEST', message: 'relativeId is required' }, { status: 400 })

  const index = await getAdminIndex(env)
  const post = index.posts.find((item) => item.relativeId === relativeId)
  if (!post) return json({ error: 'NOT_FOUND', message: 'Post not found' }, { status: 404 })

  const fallbackPath = buildPostPaths({
    postsDir: requireConfig(env).POSTS_DIR,
    relativeId,
  }).postPath
  const file = await getGitHubFile(env, post.path || fallbackPath)
  const response: PostContentResponse = {
    post,
    markdown: file.content,
    sha: file.sha,
  }

  return json(response)
}
