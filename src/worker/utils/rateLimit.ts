import type { WorkerEnv } from '../env'
import { json } from './response'

export async function enforceRateLimit(request: Request, env: WorkerEnv, pathname: string): Promise<Response | null> {
  const login = pathname === '/api/auth/login' && request.method === 'POST'
  const limiter = login ? env.LOGIN_RATE_LIMITER : env.API_RATE_LIMITER
  // CF-Connecting-IP is supplied by Cloudflare. Never trust client-supplied X-Forwarded-For.
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
  const { success } = await limiter.limit({ key: `hexo-blog-admin:${ip}` })
  if (success) return null

  return json({ error: 'RATE_LIMITED', message: 'Too many requests. Try again later.' }, {
    status: 429,
    headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' },
  })
}
