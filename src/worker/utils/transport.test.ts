import { describe, expect, it } from 'vitest'
import type { WorkerEnv } from '../env'
import { createSessionCookie, clearSessionCookie } from './auth'
import { checkTransport, withTransportHeaders } from './transport'

const production = { ADMIN_ALLOWED_HOST: 'admin.blog.plfjy.top' }
const domain = 'admin.blog.plfjy.top'

describe('production transport policy', () => {
  it.each(['hexo-blog-admin.plfjy.workers.dev', 'version-hexo-blog-admin.plfjy.workers.dev', 'other.example.com', 'localhost'])('rejects unexpected production host %s', hostname => {
    expect(checkTransport(new Request('https://' + hostname + '/api/health'), production)?.status).toBe(421)
  })
  it('rejects mismatched Host headers', () => {
    expect(checkTransport(new Request('https://' + domain + '/api/health', { headers: { Host: 'other.example.com' } }), production)?.status).toBe(421)
  })
  it('redirects ordinary navigation and rejects plaintext API requests', () => {
    const navigation = checkTransport(new Request('http://' + domain + '/login?next=posts'), production)
    expect(navigation?.status).toBe(308)
    expect(navigation?.headers.get('location')).toBe('https://' + domain + '/login?next=posts')
    expect(checkTransport(new Request('http://' + domain + '/api/auth/login', { method: 'POST', body: '{}' }), production)?.status).toBe(400)
    expect(checkTransport(new Request('http://' + domain + '/api/health'), production)?.status).toBe(400)
  })
  it('sets HSTS without changing existing response headers or body', async () => {
    const request = new Request('https://' + domain + '/api/health')
    expect(checkTransport(request, production)).toBeNull()
    const response = withTransportHeaders(request, production, new Response('ok', { headers: { 'Set-Cookie': 'a=b' } }))
    expect(response.headers.get('strict-transport-security')).toBe('max-age=31536000')
    expect(response.headers.get('set-cookie')).toBe('a=b')
    expect(await response.text()).toBe('ok')
  })
  it('keeps local Vite dev and loopback preview available', () => {
    expect(checkTransport(new Request('http://localhost:4173/api/health'), {})).toBeNull()
    expect(checkTransport(new Request('http://192.168.1.10:5173/api/health'), { LOCAL_DEV: 'true' })).toBeNull()
    expect(withTransportHeaders(new Request('http://localhost:5173/'), {}, new Response()).headers.has('strict-transport-security')).toBe(false)
  })
  it('requires HTTPS even without the optional hostname binding', () => {
    expect(checkTransport(new Request('http://custom.example.com/api/auth/login', { method: 'POST' }), {})?.status).toBe(400)
    expect(checkTransport(new Request('https://test.workers.dev/api/health'), {})?.status).toBe(421)
  })
  it('keeps production session cookies secure and host-only', async () => {
    const request = new Request('https://' + domain + '/api/auth/login')
    const cookie = await createSessionCookie({ ADMIN_PASSWORD: 'local-test-only' } as WorkerEnv, request, 'admin')
    for (const value of [cookie, clearSessionCookie(request)]) {
      expect(value).toContain('; Secure')
      expect(value).toContain('; HttpOnly')
      expect(value).toContain('; SameSite=Lax')
      expect(value).toContain('; Path=/')
      expect(value).not.toContain('Domain=')
    }
    expect(await createSessionCookie({ ADMIN_PASSWORD: 'local-test-only' } as WorkerEnv, new Request('http://localhost:5173/'), 'admin')).not.toContain('; Secure')
  })
})
