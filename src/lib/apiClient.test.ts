// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, getJson } from './apiClient'
import { registerEditorSnapshotFlusher } from './editorRecovery'

afterEach(() => vi.unstubAllGlobals())

describe('api client retry metadata', () => {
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
