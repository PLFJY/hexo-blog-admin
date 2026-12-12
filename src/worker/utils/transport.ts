import type { WorkerEnv } from '../env'
import { json } from './response'

const hsts = 'max-age=31536000'
type TransportEnv = Pick<WorkerEnv, 'ADMIN_ALLOWED_HOST' | 'LOCAL_DEV'>

function isLocalDevelopment(url: URL, env: TransportEnv): boolean {
  // The Vite dev-only binding also supports pnpm dev --host on a local network.
  // Without a production host configured, keep loopback preview/dev working.
  return env.LOCAL_DEV === 'true' || (!env.ADMIN_ALLOWED_HOST &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
}

export function checkTransport(request: Request, env: TransportEnv): Response | null {
  const url = new URL(request.url)
  const hostname = url.hostname.toLowerCase()
  // Refuse both standard and version-prefixed Cloudflare default hostnames.
  if (hostname === 'workers.dev' || hostname.endsWith('.workers.dev')) {
    return json({ error: 'HOST_NOT_ALLOWED' }, { status: 421, headers: { 'Cache-Control': 'no-store' } })
  }
  if (isLocalDevelopment(url, env)) return null

  const allowed = env.ADMIN_ALLOWED_HOST?.trim().toLowerCase()
  const host = request.headers.get('host')
  if ((env.ADMIN_ALLOWED_HOST !== undefined && (!allowed || hostname !== allowed)) ||
      (host !== null && host.toLowerCase() !== url.host.toLowerCase()) || url.port) {
    return json({ error: 'HOST_NOT_ALLOWED' }, { status: 421, headers: { 'Cache-Control': 'no-store' } })
  }
  if (url.protocol === 'https:') return null
  if (url.protocol === 'http:' && (request.method === 'GET' || request.method === 'HEAD') &&
      !url.pathname.startsWith('/api/')) {
    url.protocol = 'https:'
    return new Response(null, { status: 308, headers: { Location: url.toString(), 'Cache-Control': 'no-store' } })
  }
  // Never authenticate or redirect a plaintext API submission with credentials.
  return json({ error: 'HTTPS_REQUIRED' }, { status: 400, headers: { 'Cache-Control': 'no-store' } })
}

export function withTransportHeaders(request: Request, env: TransportEnv, response: Response): Response {
  const url = new URL(request.url)
  if (url.protocol !== 'https:' || isLocalDevelopment(url, env)) return response
  const headers = new Headers(response.headers)
  headers.set('Strict-Transport-Security', hsts)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
