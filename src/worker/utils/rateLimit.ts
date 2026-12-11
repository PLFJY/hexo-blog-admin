import type { WorkerEnv } from '../env'
import { json } from './response'

export function rateLimited(retryAfter = 60): Response {
  return json({ error: 'RATE_LIMITED', message: 'Too many requests. Try again later.' }, {
    status: 429,
    headers: { 'Retry-After': String(Math.max(1, Math.ceil(retryAfter))), 'Cache-Control': 'no-store' },
  })
}

export async function enforceRateLimit(request: Request, env: WorkerEnv, pathname: string): Promise<Response | null> {
  const login = pathname === '/api/auth/login' && request.method === 'POST'
  const limiter = login ? env.LOGIN_RATE_LIMITER : env.API_RATE_LIMITER
  // CF-Connecting-IP is supplied by Cloudflare. Never trust client-supplied X-Forwarded-For.
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
  const { success } = await limiter.limit({ key: `hexo-blog-admin:${ip}` })
  if (!success) return rateLimited()
  // Bound requests forwarded to the global guard even when clients rotate IPs.
  if (login && !(await env.LOGIN_ADMISSION_LIMITER.limit({ key: 'login-admission' })).success) return rateLimited()
  return null
}
