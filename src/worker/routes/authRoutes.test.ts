import { describe, expect, it, vi } from 'vitest'
import type { WorkerEnv } from '../env'
import { handleCreateUser, handleLogin } from './authRoutes'
import { timingSafeEqual, verifyLogin } from '../utils/auth'

function fixture(allowed = true) {
  const reserve = vi.fn(async () => allowed
    ? { allowed: true, windowStart: 0, sequence: 1 }
    : { allowed: false, retryAfter: 17 })
  const succeeded = vi.fn(async () => {})
  const get = vi.fn(async () => null)
  const env = {
    ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'test-password',
    BLOG_ADMIN_KV: { get },
    LOGIN_GUARD: { idFromName: () => 'id', get: () => ({ reserve, succeeded }) },
  } as unknown as WorkerEnv
  const request = (username: string, password: string) => new Request('https://example.com/api/auth/login', {
    method: 'POST', body: JSON.stringify({ username, password }),
  })
  return { env, get, reserve, succeeded, request }
}

describe('login admission', () => {
  it('rejects a limited KV user before any KV lookup', async () => {
    const f = fixture(false)
    const response = await handleLogin(f.request('guest', 'wrong'), f.env)
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('17')
    expect(f.get).not.toHaveBeenCalled()
  })

  it('does not spend KV budget or query KV for the built-in admin', async () => {
    const f = fixture()
    const response = await handleLogin(f.request('admin', 'wrong'), f.env)
    expect(response.status).toBe(401)
    expect(f.reserve).toHaveBeenCalledWith(expect.any(String), false)
    expect(f.get).not.toHaveBeenCalled()
    expect(f.succeeded).not.toHaveBeenCalled()
  })

  it('clears admitted account failures on success', async () => {
    const f = fixture()
    const response = await handleLogin(f.request('admin', 'test-password'), f.env)
    expect(response.status).toBe(200)
    expect(f.succeeded).toHaveBeenCalledWith(expect.any(String), { allowed: true, windowStart: 0, sequence: 1 })
    expect(response.headers.get('set-cookie')).toContain('hba_session=')
  })

  it('reserves budget before a non-admin lookup', async () => {
    const f = fixture()
    expect((await handleLogin(f.request('guest', 'wrong'), f.env)).status).toBe(401)
    expect(f.reserve).toHaveBeenCalledWith(expect.any(String), true)
    expect(f.reserve.mock.invocationCallOrder[0]).toBeLessThan(f.get.mock.invocationCallOrder[0])
  })
})

describe('runtime credential validation', () => {
  it.each([null, [], 123, 'abc', {}, { username: 'admin', password: { length: 20 } },
    { username: [], password: 'pass' }, { username: 'admin', password: null },
    { username: ' '.repeat(4), password: 'pass' }, { username: 'a'.repeat(257), password: 'pass' },
    { username: 'admin', password: 'x'.repeat(4097) }].map(payload => [payload] as const))('rejects malformed credentials before accessing storage', async payload => {
    const f = fixture()
    const makeRequest = () => new Request('https://example.com/api/auth/login', { method: 'POST', body: JSON.stringify(payload) })
    const response = await handleLogin(makeRequest(), f.env)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'INVALID_REQUEST' })
    expect((await handleCreateUser(f.env, makeRequest())).status).toBe(400)
    expect(f.reserve).not.toHaveBeenCalled()
    expect(f.get).not.toHaveBeenCalled()
  })
  it('rejects invalid JSON', async () => {
    const f = fixture()
    expect((await handleLogin(new Request('https://example.com/api/auth/login', { method: 'POST', body: '{' }), f.env)).status).toBe(400)
    expect(f.reserve).not.toHaveBeenCalled()
  })
  it('guards the low-level comparison and authentication function', async () => {
    const f = fixture()
    expect(timingSafeEqual({ length: 4 }, 'pass')).toBe(false)
    expect(timingSafeEqual(null, 'pass')).toBe(false)
    expect(timingSafeEqual('pass', 'pass')).toBe(true)
    expect(await verifyLogin(f.env, 'guest', {} as string)).toBeNull()
    expect(f.get).not.toHaveBeenCalled()
  })
})

describe('Turnstile admission', () => {
  it('rejects missing challenge tokens before account reservation or KV reads', async () => {
    const f = fixture()
    f.env.TURNSTILE_SITE_KEY = 'test-site-key'
    f.env.TURNSTILE_SECRET_KEY = 'test-secret-key'
    const response = await handleLogin(f.request('guest', 'wrong'), f.env)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'CHALLENGE_REQUIRED' })
    expect(f.reserve).not.toHaveBeenCalled()
    expect(f.get).not.toHaveBeenCalled()
  })
})
