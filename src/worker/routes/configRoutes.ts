import type { WorkerEnv } from '../env'
import type { AdminUiSettingsResponse, UpdateAdminUiSettingsRequest } from '../../shared/apiTypes'
import { getConfigValue, setConfigValue } from '../services/kv/kvConfig'
import { publicConfig } from '../utils/config'
import { json } from '../utils/response'
import { readJson, optional, stringValue, booleanValue, InvalidRequestError } from '../utils/input'
import { getSetupStatus } from '../utils/setup'
import { clearSessionCookie, getSessionUser } from '../utils/auth'

const ADMIN_BACKGROUND_URL_KEY = 'adminBackgroundUrl'
const ASSET_PUBLIC_URL_DEBUG_KEY = 'assetPublicUrlDebug'

export async function handleSetupStatus(env: WorkerEnv, request: Request): Promise<Response> {
  const setup = await getSetupStatus(env, false)
  const authenticated = await getSessionUser(request, env)
  const config = authenticated ? setup.config : Object.fromEntries(
    Object.entries(setup.config).map(([key, value]) => [key, value ? '(configured)' : '']),
  )
  return json({ ...setup, config }, {
    headers: { 'Cache-Control': 'no-store', ...(setup.configured ? {} : { 'set-cookie': clearSessionCookie(request) }) },
  })
}

export function handlePublicConfig(env: WorkerEnv): Response {
  return json(publicConfig(env))
}

function normalizeBackgroundUrl(value: unknown): string {
  if (typeof value !== 'string') throw new Error('backgroundUrl must be a string')

  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed.length > 2048) throw new Error('backgroundUrl is too long')

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('backgroundUrl must be a valid URL')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('backgroundUrl must use http or https')
  }

  return parsed.href
}

export async function handleAdminUiSettings(env: WorkerEnv): Promise<Response> {
  const backgroundUrl = (await getConfigValue(env, ADMIN_BACKGROUND_URL_KEY)) ?? ''
  const assetPublicUrlDebug = (await getConfigValue(env, ASSET_PUBLIC_URL_DEBUG_KEY)) === 'true'
  return json({ backgroundUrl, assetPublicUrlDebug } satisfies AdminUiSettingsResponse)
}

export async function handleUpdateAdminUiSettings(env: WorkerEnv, request: Request): Promise<Response> {
  const payload = await readJson<Partial<UpdateAdminUiSettingsRequest>>(request, { backgroundUrl: optional(stringValue), assetPublicUrlDebug: optional(booleanValue) })
  let backgroundUrl: string
  if (payload.backgroundUrl === undefined) {
    backgroundUrl = (await getConfigValue(env, ADMIN_BACKGROUND_URL_KEY)) ?? ''
  } else {
    try { backgroundUrl = normalizeBackgroundUrl(payload.backgroundUrl) }
    catch { throw new InvalidRequestError() }
  }
  const assetPublicUrlDebug = typeof payload.assetPublicUrlDebug === 'boolean'
    ? payload.assetPublicUrlDebug
    : (await getConfigValue(env, ASSET_PUBLIC_URL_DEBUG_KEY)) === 'true'

  await setConfigValue(env, ADMIN_BACKGROUND_URL_KEY, backgroundUrl)
  await setConfigValue(env, ASSET_PUBLIC_URL_DEBUG_KEY, assetPublicUrlDebug ? 'true' : '')
  return json({ backgroundUrl, assetPublicUrlDebug } satisfies AdminUiSettingsResponse)
}
