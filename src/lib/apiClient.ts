import { flushEditorSnapshots } from './editorRecovery'

export class ApiError extends Error {
  readonly status: number
  readonly payload: unknown
  readonly retryAfterMs?: number

  constructor(message: string, status: number, payload: unknown, retryAfterMs?: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.payload = payload
    this.retryAfterMs = retryAfterMs
  }
}

export function buildApiUrl(path: string) {
  let normalized = path.startsWith('/') ? path : `/${path}`

  if (normalized.startsWith('/api/')) {
    normalized = normalized.slice('/api'.length)
  }

  return `/api${normalized}`
}

export async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(buildApiUrl(path), {
    ...init,
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...init?.headers,
    },
  })
  const text = await response.text()
  let payload: unknown = null
  if (text) {
    try {
      payload = JSON.parse(text) as unknown
    } catch {
      payload = { message: text }
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !path.includes('/auth/status')) {
      const recovery = flushEditorSnapshots()
      window.dispatchEvent(new CustomEvent('hba:auth-expired', { detail: recovery }))
    }
    const message =
      typeof payload === 'object' &&
      payload !== null &&
      'message' in payload &&
      typeof payload.message === 'string'
        ? payload.message
        : response.statusText || 'Request failed'
    const retryAfter = response.headers.get('retry-after')
    const retryAfterMs = retryAfter
      ? /^\d+(?:\.\d+)?$/.test(retryAfter.trim())
        ? Math.max(0, Number(retryAfter) * 1_000)
        : Math.max(0, Date.parse(retryAfter) - Date.now())
      : undefined
    throw new ApiError(message, response.status, payload, Number.isFinite(retryAfterMs) ? retryAfterMs : undefined)
  }

  return payload as T
}

export async function sendJson<T>(path: string, method: 'POST' | 'PUT' | 'DELETE', body?: unknown): Promise<T> {
  return getJson<T>(path, {
    method,
    headers: {
      'content-type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}
