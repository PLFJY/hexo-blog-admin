import type { SetupStatus } from '../../shared/apiTypes'
import { ensureD1Schema } from '../services/d1/d1Schema'
import type { WorkerEnv } from '../env'
import { logInternalError } from './logging'
import { hasValue, publicConfig } from './config'

export async function getSetupStatus(env: WorkerEnv, initializeSchema = true): Promise<SetupStatus> {
  const missing: string[] = []

  if (!hasValue(env.GITHUB_OWNER)) missing.push('GITHUB_OWNER')
  if (!hasValue(env.GITHUB_REPO)) missing.push('GITHUB_REPO')
  if (!hasValue(env.GITHUB_BRANCH)) missing.push('GITHUB_BRANCH')
  if (!hasValue(env.POSTS_DIR)) missing.push('POSTS_DIR')
  if (!hasValue(env.BLOG_PUBLIC_URL)) missing.push('BLOG_PUBLIC_URL')
  if (!hasValue(env.ADMIN_INDEX_PATH)) missing.push('ADMIN_INDEX_PATH')
  if (!hasValue(env.GITHUB_TOKEN)) missing.push('GITHUB_TOKEN')
  if (!hasValue(env.ADMIN_USERNAME)) missing.push('ADMIN_USERNAME')
  if (!hasValue(env.ADMIN_PASSWORD)) missing.push('ADMIN_PASSWORD')
  if (!env.BLOG_ADMIN_KV) missing.push('BLOG_ADMIN_KV')
  if (!env.BLOG_ADMIN_DB) missing.push('BLOG_ADMIN_DB')
  // R2 is optional: draft image staging falls back to the KV namespace below.
  if (!env.BLOG_ASSET_CACHE && !env.BLOG_ADMIN_KV) missing.push('BLOG_ASSET_CACHE')

  if (initializeSchema && env.BLOG_ADMIN_DB) {
    try {
      await ensureD1Schema(env)
    } catch (error) {
      logInternalError(error, env, 'setup-schema')
      missing.push('BLOG_ADMIN_DB_SCHEMA')
    }
  }

  return {
    configured: missing.length === 0,
    missing,
    config: publicConfig(env),
  }
}

export function hasGitHubConfig(env: WorkerEnv) {
  return hasValue(env.GITHUB_OWNER) && hasValue(env.GITHUB_REPO) && hasValue(env.GITHUB_TOKEN)
}
