import type { WorkerEnv } from '../env'
import { clearSessionCookie, createSessionCookie, createUser, deleteUser, getSessionUser, listUsers, verifyLogin, isBuiltInLogin } from '../utils/auth'
import { json } from '../utils/response'
import { rateLimited } from '../utils/rateLimit'

export async function handleAuthStatus(request: Request, env: WorkerEnv): Promise<Response> {
  const user = await getSessionUser(request, env)
  return json({ authenticated: Boolean(user), user })
}

const MAX_LOGIN_BODY_BYTES = 64 * 1024

async function readLoginBody(request: Request): Promise<unknown> {
  if (Number(request.headers.get('content-length')) > MAX_LOGIN_BODY_BYTES || !request.body) throw new Error('Invalid body')
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let length = 0
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_LOGIN_BODY_BYTES) {
        await reader.cancel()
        throw new Error('Invalid body')
      }
      text += decoder.decode(value, { stream: true })
    }
    return JSON.parse(text + decoder.decode())
  } finally {
    reader.releaseLock()
  }
}

export async function handleLogin(request: Request, env: WorkerEnv): Promise<Response> {
  let body: unknown
  try {
    body = await readLoginBody(request)
  } catch {
    return json({ error: 'INVALID_REQUEST' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'INVALID_REQUEST' }, { status: 400 })
  }
  const { username, password } = body as Record<string, unknown>
  if (typeof username !== 'string' || typeof password !== 'string' ||
      !username || !password || username.length > 256 || password.length > 4096) {
    return json({ error: 'INVALID_REQUEST' }, { status: 400 })
  }
  const accountBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(username.toLowerCase()))
  const account = Array.from(new Uint8Array(accountBytes), byte => byte.toString(16).padStart(2, '0')).join('')
  const guard = env.LOGIN_GUARD.get(env.LOGIN_GUARD.idFromName('global-login-v1'))
  // Reserve before any password check or KV user read. Built-in admin does not
  // consume the KV budget, including when the supplied password is incorrect.
  const reservation = await guard.reserve(account, !isBuiltInLogin(env, username))
  if (!reservation.allowed) return rateLimited(reservation.retryAfter)

  const user = await verifyLogin(env, username, password)
  if (!user) {
    return json({ error: 'INVALID_CREDENTIALS' }, { status: 401 })
  }

  await guard.succeeded(account, reservation)
  return json(
    { authenticated: true, user },
    {
      headers: {
        'set-cookie': await createSessionCookie(env, request, user.username),
      },
    },
  )
}

export function handleLogout(request: Request): Response {
  return json(
    { authenticated: false },
    {
      headers: {
        'set-cookie': clearSessionCookie(request),
      },
    },
  )
}

export async function handleListUsers(env: WorkerEnv): Promise<Response> {
  return json({ users: await listUsers(env) })
}

export async function handleCreateUser(env: WorkerEnv, request: Request): Promise<Response> {
  const body = (await request.json()) as { username?: string; password?: string }
  return json(await createUser(env, body.username ?? '', body.password ?? ''), { status: 201 })
}

export async function handleDeleteUser(env: WorkerEnv, username: string): Promise<Response> {
  return json(await deleteUser(env, username))
}
