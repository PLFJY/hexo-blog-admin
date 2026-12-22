// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, getJson } from './apiClient'
import { registerEditorSnapshotFlusher } from './editorRecovery'

afterEach(() => vi.unstubAllGlobals())

describe('api client retry metadata', () => {
  it('keeps the error code and HTTP status when an API response has no reason phrase', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'FORBIDDEN' }), {
      status: 403,
    })))
    await expect(getJson('/users')).rejects.toMatchObject({
      status: 403,
      message: 'HTTP 403 · FORBIDDEN · /api/users',
      payload: { error: 'FORBIDDEN' },
    })
  })

  it('includes distinct machine codes and omits query parameters from fallback diagnostics', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'CONFLICT', code: 'GITHUB_FILE_CHANGED' }), {
      status: 409,
    })))
    await expect(getJson('/posts/content?relativeId=private')).rejects.toMatchObject({
      message: 'HTTP 409 · CONFLICT / GITHUB_FILE_CHANGED · /api/posts/content',
    })
  })

  it('preserves an explicit server message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'INVALID_REQUEST', message: 'Invalid input' }), {
      status: 400,
    })))
    await expect(getJson('/users')).rejects.toMatchObject({ message: 'Invalid input', status: 400 })
  })

  it('parses Retry-After seconds from transient API responses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: 'rate limited' }), {
      status: 429,
      headers: { 'Retry-After': '2.5', 'Content-Type': 'application/json' },
    })))

    const error = await getJson('/drafts/test').catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 429, retryAfterMs: 2_500 })
  })

  it('hands unsaved Markdown to the auth gate when a 401 recovery write fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: 'sign in again' }), { status: 401 })))
    const unsubscribe = registerEditorSnapshotFlusher(() => ({ stored: false, markdown: '# Still in memory' }))
    const onExpired = vi.fn()
    window.addEventListener('hba:auth-expired', onExpired)

    try {
      await expect(getJson('/drafts/test')).rejects.toMatchObject({ status: 401 })
      expect(onExpired).toHaveBeenCalledOnce()
      expect(onExpired.mock.calls[0]?.[0]).toMatchObject({
        detail: { stored: false, documents: ['# Still in memory'] },
      })
    } finally {
      unsubscribe()
      window.removeEventListener('hba:auth-expired', onExpired)
    }
  })
})
