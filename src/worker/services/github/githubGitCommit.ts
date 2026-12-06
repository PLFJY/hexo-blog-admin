import type { WorkerEnv } from '../../env'
import { requireConfig } from '../../utils/config'
import { githubFetch, githubJson } from './githubClient'

export type GitCommitFile = {
  path: string
  encoding: 'utf-8' | 'base64'
  content: string
}

export type GitBatchCommitRequest = {
  branch: string
  message: string
  files: GitCommitFile[]
  deletions?: string[]
  expectedFiles?: Record<string, string | null>
  operationId?: string
  operationBinding?: string
  beforeRefUpdate?: () => Promise<void>
}

export class GitHubFileConflictError extends Error {
  constructor(message = 'A GitHub file changed while this edit was open') {
    super(message)
    this.name = 'GitHubFileConflictError'
  }
}

export async function findCommitByOperationId(env: WorkerEnv, branch: string, operationId: string, operationBinding?: string): Promise<string | undefined> {
  const owner = encodeURIComponent(env.GITHUB_OWNER ?? '')
  const repo = encodeURIComponent(env.GITHUB_REPO ?? '')
  const commits = await githubJson<Array<{ sha: string; commit: { message: string } }>>(
    env,
    `/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=100`,
  )
  const marker = `Hexo-Blog-Admin-Operation: ${operationId}`
  const bindingMarker = operationBinding ? `Hexo-Blog-Admin-Binding: ${operationBinding}` : undefined
  return commits.find((entry) => {
    const lines = entry.commit.message.split(/\r?\n/)
    return lines.some((line) => line === marker) && (!bindingMarker || lines.some((line) => line === bindingMarker))
  })?.sha
}

export async function findFileBlobShaInCommit(env: WorkerEnv, commitSha: string, path: string): Promise<string | undefined> {
  const owner = encodeURIComponent(env.GITHUB_OWNER ?? '')
  const repo = encodeURIComponent(env.GITHUB_REPO ?? '')
  const commit = await githubJson<{ files?: Array<{ filename: string; sha?: string }> }>(
    env,
    `/repos/${owner}/${repo}/commits/${encodeURIComponent(commitSha)}`,
  )
  return commit.files?.find((file) => file.filename === path)?.sha
}

export async function createBatchCommit(
  env: WorkerEnv,
  request: GitBatchCommitRequest,
): Promise<{ commitSha: string; fileShas: Record<string, string> }> {
  const owner = encodeURIComponent(env.GITHUB_OWNER ?? '')
  const repo = encodeURIComponent(env.GITHUB_REPO ?? '')
  const branch = request.branch || requireConfig(env).GITHUB_BRANCH
  const ref = await githubJson<{ object: { sha: string } }>(
    env,
    `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
  )
  const currentCommit = await githubJson<{ tree: { sha: string } }>(
    env,
    `/repos/${owner}/${repo}/git/commits/${ref.object.sha}`,
  )

  for (const [path, expectedSha] of Object.entries(request.expectedFiles ?? {})) {
    const encodedPath = path.split('/').map(encodeURIComponent).join('/')
    const response = await githubFetch(env, `/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(ref.object.sha)}`)
    if (response.status === 404) {
      if (expectedSha !== null) throw new GitHubFileConflictError(`GitHub file changed: ${path}`)
      continue
    }
    if (!response.ok) throw new Error(`GitHub content request failed: ${response.status}`)
    const file = await response.json() as { sha?: string }
    if (expectedSha === null || file.sha !== expectedSha) throw new GitHubFileConflictError(`GitHub file changed: ${path}`)
  }

  const blobs = await Promise.all(
    request.files.map(async (file) => ({
      file,
      blob: await githubJson<{ sha: string }>(env, `/repos/${owner}/${repo}/git/blobs`, {
        method: 'POST',
        body: JSON.stringify({
          content: file.content,
          encoding: file.encoding === 'base64' ? 'base64' : 'utf-8',
        }),
      }),
    })),
  )

  // A path that is both written and deleted would be dropped by git (the later
  // tree entry wins), so a delete can never override a file in the same commit.
  const writtenPaths = new Set(blobs.map(({ file }) => file.path))
  const deletions = Array.from(new Set(request.deletions ?? [])).filter((path) => !writtenPaths.has(path))

  const tree = [
    ...blobs.map(({ file, blob }) => ({
      path: file.path,
      mode: '100644',
      type: 'blob',
      sha: blob.sha,
    })),
    ...deletions.map((path) => ({
      path,
      mode: '100644',
      type: 'blob',
      sha: null,
    })),
  ]

  const newTree = await githubJson<{ sha: string }>(env, `/repos/${owner}/${repo}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({
      base_tree: currentCommit.tree.sha,
      tree,
    }),
  })

  const message = request.operationId
    ? `${request.message}\n\nHexo-Blog-Admin-Operation: ${request.operationId}${request.operationBinding ? `\nHexo-Blog-Admin-Binding: ${request.operationBinding}` : ''}`
    : request.message
  const newCommit = await githubJson<{ sha: string }>(env, `/repos/${owner}/${repo}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({
      message,
      tree: newTree.sha,
      parents: [ref.object.sha],
    }),
  })

  await request.beforeRefUpdate?.()

  // Use a single Git Data API commit so Markdown, assets, and deletions land atomically.
  const update = await githubFetch(env, `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
    method: 'PATCH',
    body: JSON.stringify({
      sha: newCommit.sha,
      force: false,
    }),
  })
  if (!update.ok) {
    const payload = await update.json().catch(() => null) as { message?: string } | null
    if (update.status === 409 || update.status === 422) throw new GitHubFileConflictError(payload?.message || 'GitHub branch changed before commit')
    throw new Error(payload?.message || `GitHub request failed: ${update.status}`)
  }

  return {
    commitSha: newCommit.sha,
    fileShas: Object.fromEntries(blobs.map(({ file, blob }) => [file.path, blob.sha])),
  }
}
