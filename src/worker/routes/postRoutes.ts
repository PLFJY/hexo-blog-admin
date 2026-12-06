import type { BatchPostsRequest, BatchPostsResponse, PostContentResponse, PublishPostRequest, PublishPostResponse, TogglePostPublishedRequest, TogglePostPublishedResponse } from '../../shared/postTypes'
import type { WorkerEnv } from '../env'
import { buildPostAssetPaths, buildPostPaths } from '../../features/posts/postPathUtils'
import { hasSharedAssetDir, resolveAssetLayout } from '../services/assets/assetLayout'
import { isSharedAssetNameTaken, sharedAssetsSafeToDelete } from '../services/assets/assetUsage'
import { ensureFrontMatterDate, extractFrontMatterTitle, setFrontMatterBoolean } from '../../shared/frontMatter'
import { removeMarkdownImageReferences } from '../../shared/markdownAssets'
import { deleteDraftAssetManifest, getDraftAsset, getDraftAssetManifest } from '../services/d1/d1DraftAssets'
import { getGitHubFile, getGitHubFileBase64 } from '../services/github/githubContent'
import { createBatchCommit, GitHubFileConflictError } from '../services/github/githubGitCommit'
import { getAdminIndex } from '../services/indexer/adminIndex'
import { getPostAssetIndex, getPostSourceAssets } from '../services/indexer/postAssetIndex'
import { requireConfig } from '../utils/config'
import { assertSafeImageFilename, assertSafeRelativeId, assertSafeRepoPath } from '../utils/pathSafety'
import { json } from '../utils/response'

type RenamePostAssetRequest = {
  relativeId?: string
  repoPath?: string
  filename?: string
  markdown?: string
  expectedSha?: string
}

type DeletePostAssetRequest = {
  relativeId?: string
  repoPath?: string
  markdownPath?: string
  markdown?: string
  expectedSha?: string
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

const replaceAll = (value: string, from: string, to: string) => value.split(from).join(to)

export async function handleRenamePostAsset(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = (await request.json()) as RenamePostAssetRequest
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

  const paths = buildPostAssetPaths({ postsDir: config.POSTS_DIR, relativeId, filename, ...resolveAssetLayout(env) })
  const duplicate =
    sourceAssets.some((item) => item.repoPath !== oldRepoPath && (item.repoPath === paths.finalRepoPath || item.markdownPath === paths.markdownPath)) ||
    // Shared dirs are global: the new name must be free for every post and draft.
    (filename !== asset.filename && (await isSharedAssetNameTaken(env, filename)))
  if (duplicate) return json({ error: 'CONFLICT', message: 'Asset filename already exists' }, { status: 409 })

  const image = await getGitHubFileBase64(env, oldRepoPath)
  const markdown = replaceAll(body.markdown ?? (await getGitHubFile(env, post.path).then((file) => file.content)), asset.markdownPath, paths.markdownPath)
  const commit = await createBatchCommit(env, {
    branch: config.GITHUB_BRANCH,
    message: `Rename asset ${asset.filename} to ${filename}`,
    files: [
      { path: post.path, encoding: 'utf-8', content: markdown },
      { path: paths.finalRepoPath, encoding: 'base64', content: image.contentBase64 },
    ],
    deletions: [oldRepoPath],
    expectedFiles: body.expectedSha ? { [post.path]: body.expectedSha } : undefined,
  })

  return json({
    commitSha: commit.commitSha,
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
  const body = (await request.json()) as DeletePostAssetRequest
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
  const markdown = removeMarkdownImageReferences(body.markdown ?? (await getGitHubFile(env, post.path).then((file) => file.content)), asset.markdownPath)
  const commit = await createBatchCommit(env, {
    branch: config.GITHUB_BRANCH,
    message: `Delete asset ${asset.markdownPath}`,
    files: [{ path: post.path, encoding: 'utf-8', content: markdown }],
    deletions: [repoPath],
    expectedFiles: body.expectedSha ? { [post.path]: body.expectedSha } : undefined,
  })
  return json({ commitSha: commit.commitSha, markdown })
}

export async function handleRenamePost(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = (await request.json()) as RenamePostRequest
  if (!body.relativeId || !body.newRelativeId) {
    return json({ error: 'BAD_REQUEST', message: 'relativeId and newRelativeId are required' }, { status: 400 })
  }
  const relativeId = assertSafeRelativeId(body.relativeId)
  const newRelativeId = assertSafeRelativeId(body.newRelativeId)
  const config = requireConfig(env)
  const index = await getAdminIndex(env)
  const post = index.posts.find((item) => item.relativeId === relativeId)
  if (!post) return json({ error: 'NOT_FOUND', message: 'Post not found' }, { status: 404 })
  const sourceAssets = await getPostSourceAssets(env, relativeId, index)

  const oldPaths = buildPostPaths({ postsDir: config.POSTS_DIR, relativeId })
  const newPaths = buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: newRelativeId })
  const currentMarkdown: string = body.markdown ?? (await getGitHubFile(env, post.path || oldPaths.postPath).then((file) => file.content))
  // A shared asset dir keeps images independent of the post path, so renaming a
  // post must not move or rewrite them.
  const sharedAssets = hasSharedAssetDir(env)
  const markdown = sharedAssets
    ? currentMarkdown
    : replaceAll(currentMarkdown, `${oldPaths.postSlug}/`, `${newPaths.postSlug}/`)
  const assetFiles = sharedAssets
    ? []
    : await Promise.all(
        sourceAssets.map(async (asset) => {
          const filename = assertSafeImageFilename(asset.filename)
          const image = await getGitHubFileBase64(env, assertSafeRepoPath(env, asset.repoPath))
          const paths = buildPostAssetPaths({ postsDir: config.POSTS_DIR, relativeId: newRelativeId, filename })
          return { path: paths.finalRepoPath, encoding: 'base64' as const, content: image.contentBase64 }
        }),
      )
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
    expectedFiles: body.expectedSha
      ? { [post.path || oldPaths.postPath]: body.expectedSha, [newPaths.postPath]: null }
      : undefined,
  })

  return json({ commitSha: commit.commitSha, relativeId: newRelativeId, markdown })
}

export async function handleDeletePost(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = (await request.json()) as DeletePostRequest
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
  const deletions = [post.path || paths.postPath, ...deletable.map((asset) => assertSafeRepoPath(env, asset.repoPath))]
  const commit = await createBatchCommit(env, {
    branch: config.GITHUB_BRANCH,
    message: `Delete post ${relativeId}`,
    files: [],
    deletions,
    expectedFiles: body.expectedSha ? { [post.path || paths.postPath]: body.expectedSha } : undefined,
  })
  return json({ commitSha: commit.commitSha, relativeId })
}

export async function handleBatchPosts(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = (await request.json()) as Partial<BatchPostsRequest>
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
    const commit = await createBatchCommit(env, {
      branch: config.GITHUB_BRANCH,
      message: `Delete ${resolvedPosts.length} posts`,
      files: [],
      deletions,
    })
    const response: BatchPostsResponse = { commitSha: commit.commitSha, relativeIds, action: body.action }
    return json(response)
  }

  const files = await Promise.all(
    resolvedPosts.map(async (post) => {
      const fallbackPath = buildPostPaths({ postsDir: config.POSTS_DIR, relativeId: post.relativeId }).postPath
      const path = post.path || fallbackPath
      const currentMarkdown = await getGitHubFile(env, path).then((file) => file.content)
      return { path, encoding: 'utf-8' as const, content: setFrontMatterBoolean(currentMarkdown, 'published', body.published!) }
    }),
  )
  const commit = await createBatchCommit(env, {
    branch: config.GITHUB_BRANCH,
    message: `${body.published ? 'Publish' : 'Unpublish'} ${resolvedPosts.length} posts`,
    files,
  })
  const response: BatchPostsResponse = { commitSha: commit.commitSha, relativeIds, action: body.action, published: body.published }
  return json(response)
}

export async function handlePublishPost(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = (await request.json()) as Partial<PublishPostRequest>
  if (!body.relativeId || typeof body.markdown !== 'string') {
    return json({ error: 'BAD_REQUEST', message: 'relativeId and markdown are required' }, { status: 400 })
  }
  const relativeId = assertSafeRelativeId(body.relativeId)
  const config = requireConfig(env)
  const index = await getAdminIndex(env)
  const post = index.posts.find((item) => item.relativeId === relativeId)
  if (!post) return json({ error: 'NOT_FOUND', message: 'Post not found' }, { status: 404 })

  const postPath = post.path || buildPostPaths({ postsDir: config.POSTS_DIR, relativeId }).postPath
  const markdown = ensureFrontMatterDate(body.markdown)
  const draftManifest = await getDraftAssetManifest(env, relativeId, relativeId)
  const draftAssetFiles = (await Promise.all(
    draftManifest.assets.map(async (asset) => {
      const object = await getDraftAsset(env, asset.key)
      if (!object) return undefined
      return {
        path: asset.finalRepoPath,
        encoding: 'base64' as const,
        content: arrayBufferToBase64(await object.arrayBuffer()),
      }
    }),
  )).filter((file): file is { path: string; encoding: 'base64'; content: string } => Boolean(file))

  let commit: { commitSha: string }
  try {
    commit = await createBatchCommit(env, {
      branch: body.branch || config.GITHUB_BRANCH,
      message: body.message || `Publish ${extractFrontMatterTitle(markdown) || relativeId}`,
      files: [
        { path: postPath, encoding: 'utf-8', content: markdown },
        ...draftAssetFiles,
      ],
      deletions: [],
      expectedFiles: body.expectedSha ? { [postPath]: body.expectedSha } : undefined,
    })
  } catch (error) {
    if (error instanceof GitHubFileConflictError) return json({ error: 'CONFLICT', code: 'GITHUB_FILE_CHANGED', message: error.message }, { status: 409 })
    throw error
  }
  await deleteDraftAssetManifest(env, relativeId)

  const response: PublishPostResponse = {
    commitSha: commit.commitSha,
    relativeId,
    markdown,
  }
  return json(response)
}

export async function handleTogglePostPublished(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = (await request.json()) as TogglePostPublishedBody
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
