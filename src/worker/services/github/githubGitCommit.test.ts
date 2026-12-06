import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkerEnv } from '../../env'

const { githubFetchMock, githubJsonMock } = vi.hoisted(() => ({
  githubFetchMock: vi.fn(),
  githubJsonMock: vi.fn(),
}))

vi.mock('./githubClient', () => ({ githubFetch: githubFetchMock, githubJson: githubJsonMock }))

import { createBatchCommit, GitHubFileConflictError } from './githubGitCommit'

const env: WorkerEnv = {
  GITHUB_OWNER: 'owner',
  GITHUB_REPO: 'blog',
  GITHUB_BRANCH: 'main',
}

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
}

describe('createBatchCommit', () => {
  beforeEach(() => {
    githubFetchMock.mockReset()
    githubJsonMock.mockReset()
    githubJsonMock.mockImplementation(async (_env: WorkerEnv, path: string, init?: RequestInit) => {
      if (path.endsWith('/git/ref/heads/main')) return { object: { sha: 'head-1' } }
      if (path.endsWith('/git/commits/head-1')) return { tree: { sha: 'tree-1' } }
      if (path.endsWith('/git/blobs') && init?.method === 'POST') return { sha: 'blob-1' }
      if (path.endsWith('/git/trees') && init?.method === 'POST') return { sha: 'tree-2' }
      if (path.endsWith('/git/commits') && init?.method === 'POST') return { sha: 'commit-2' }
      throw new Error(`Unexpected GitHub JSON request: ${path}`)
    })
    githubFetchMock.mockResolvedValue(jsonResponse({ sha: 'file-sha-1' }))
  })

  it('rejects a changed target file before preparing a commit', async () => {
    githubFetchMock.mockResolvedValueOnce(jsonResponse({ sha: 'file-sha-newer' }))

    await expect(createBatchCommit(env, {
      branch: 'main',
      message: 'Save article',
      files: [{ path: 'source/_posts/post.md', encoding: 'utf-8', content: '# stale' }],
      expectedFiles: { 'source/_posts/post.md': 'file-sha-1' },
    })).rejects.toBeInstanceOf(GitHubFileConflictError)

    expect(githubJsonMock).toHaveBeenCalledTimes(2)
    expect(githubJsonMock.mock.calls.some(([, path]) => String(path).endsWith('/git/blobs'))).toBe(false)
  })

  it('uses a non-forced branch update and reports a head race after preparing the commit', async () => {
    githubFetchMock
      .mockResolvedValueOnce(jsonResponse({ sha: 'file-sha-1' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Reference update failed' }, 422))

    await expect(createBatchCommit(env, {
      branch: 'main',
      message: 'Save article',
      files: [{ path: 'source/_posts/post.md', encoding: 'utf-8', content: '# current' }],
      expectedFiles: { 'source/_posts/post.md': 'file-sha-1' },
    })).rejects.toBeInstanceOf(GitHubFileConflictError)

    const updateCall = githubFetchMock.mock.calls[1] as [WorkerEnv, string, RequestInit]
    expect(updateCall[1]).toContain('/git/refs/heads/main')
    expect(JSON.parse(String(updateCall[2].body))).toMatchObject({ sha: 'commit-2', force: false })
  })
})
