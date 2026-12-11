import type { WorkerEnv } from '../env'
import { clearSessionCookie, createSessionCookie, createUser, deleteUser, getSessionUser, listUsers, verifyLogin, isBuiltInLogin } from '../utils/auth'
import { json } from '../utils/response'
import { readJson, stringValue, optional, validCredentials, invalidRequest, InvalidRequestError } from '../utils/input'
import { rateLimited } from '../utils/rateLimit'
import { verifyTurnstile } from '../utils/turnstile'

export async function handleAuthStatus(request: Request, env: WorkerEnv): Promise<Response> {
  const user = await getSessionUser(request, env)
  return json({ authenticated: Boolean(user), user })
}

const MAX_LOGIN_BODY_BYTES = 64 * 1024

export async function handleLogin(request: Request, env: WorkerEnv): Promise<Response> {
  let body: { username: string; password: string; turnstileToken?: string }
  try {
    body = await readJson(request, { username: stringValue, password: stringValue, turnstileToken: optional(value => typeof value === 'string' && value.length <= 2048) }, MAX_LOGIN_BODY_BYTES)
  } catch (error) {
    if (error instanceof InvalidRequestError) return invalidRequest()
    throw error
  }
  const { username, password } = body
  if (!validCredentials(username, password)) return invalidRequest()
  const challenge = await verifyTurnstile(request, env, body.turnstileToken)
  if (challenge) return challenge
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
  let body: { username: string; password: string }
  try {
    body = await readJson(request, { username: stringValue, password: stringValue }, MAX_LOGIN_BODY_BYTES)
  } catch (error) {
    if (error instanceof InvalidRequestError) return invalidRequest()
    throw error
  }
  if (!validCredentials(body.username, body.password) || body.username.trim() === env.ADMIN_USERNAME) return invalidRequest()
  return json(await createUser(env, body.username, body.password), { status: 201 })
}

export async function handleDeleteUser(env: WorkerEnv, username: string): Promise<Response> {
  if (typeof username !== 'string' || !username.trim() || username.length > 256 || username === env.ADMIN_USERNAME) return invalidRequest()
  return json(await deleteUser(env, username))
}
