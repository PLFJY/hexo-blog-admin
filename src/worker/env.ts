import type { LoginGuard } from './utils/loginGuard'

export type WorkerEnv = {
  GITHUB_OWNER?: string
  GITHUB_REPO?: string
  GITHUB_BRANCH?: string
  GITHUB_TOKEN?: string
  ADMIN_USERNAME?: string
  ADMIN_PASSWORD?: string
  ADMIN_ALLOWED_HOST?: string
  LOCAL_DEV?: string
  TURNSTILE_SITE_KEY?: string
  TURNSTILE_SECRET_KEY?: string
  POSTS_DIR?: string
  BLOG_PUBLIC_URL?: string
  BLOG_ASSET_PUBLIC_URL?: string
  ADMIN_INDEX_PATH?: string
  POST_ASSET_DIR?: string
  POST_ASSET_MARKDOWN_PREFIX?: string
  POST_ASSET_NAMING?: string
  BLOG_ADMIN_KV?: KVNamespace
  BLOG_ADMIN_DB?: D1Database
  BLOG_ASSET_CACHE?: R2Bucket
  API_RATE_LIMITER: RateLimit
  LOGIN_RATE_LIMITER: RateLimit
  LOGIN_ADMISSION_LIMITER: RateLimit
  LOGIN_GUARD: DurableObjectNamespace<LoginGuard>
  ASSETS?: Fetcher
}
