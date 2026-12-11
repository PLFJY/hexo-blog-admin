// Request boundary validation. Never put input values or parser errors in responses.
import { json } from './response'

export class InvalidRequestError extends Error {
  constructor() { super('Invalid request'); this.name = 'InvalidRequestError' }
}
export function invalidRequest(): Response {
  return json({ error: 'INVALID_REQUEST' }, { status: 400, headers: { 'Cache-Control': 'no-store' } })
}
export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
type Check = (value: unknown) => boolean
type Fields = Record<string, Check>
export const stringValue = (value: unknown): value is string => typeof value === 'string'
export const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
export const booleanValue: Check = value => typeof value === 'boolean'
export const numberValue: Check = value => typeof value === 'number' && Number.isFinite(value)
export const revision: Check = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
export const nullable = (check: Check): Check => value => value === null || check(value)
export const optional = (check: Check): Check => value => value === undefined || check(value)
export const arrayOf = (check: Check): Check => value => Array.isArray(value) && value.every(check)
export const oneOf = (...choices: string[]): Check => value => typeof value === 'string' && choices.includes(value)
export const objectOf = (fields: Fields): Check => value => isObject(value) &&
  Object.entries(fields).every(([key, check]) => check(Object.hasOwn(value, key) ? value[key] : undefined))
export const mapOf = (check: Check): Check => value => isObject(value) && Object.values(value).every(check)

export function assertInput(condition: unknown): asserts condition {
  if (!condition) throw new InvalidRequestError()
}

export function validCredentials(username: unknown, password: unknown): boolean {
  return typeof username === 'string' && username.trim().length > 0 && username.length <= 256 &&
    typeof password === 'string' && password.length > 0 && password.length <= 4096
}

async function boundedJson(request: Request, maxBytes: number): Promise<unknown> {
  assertInput(!(Number(request.headers.get('content-length')) > maxBytes) && request.body)
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let length = 0
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxBytes) {
        await reader.cancel()
        throw new InvalidRequestError()
      }
      text += decoder.decode(value, { stream: true })
    }
    return JSON.parse(text + decoder.decode()) as unknown
  } finally {
    reader.releaseLock()
  }
}

// The assertion is made only after the declared fields are checked at runtime.
export async function readJson<T>(request: Request, fields: Fields, maxBytes?: number): Promise<T> {
  let value: unknown
  try {
    value = maxBytes === undefined ? await request.json() : await boundedJson(request, maxBytes)
  } catch {
    throw new InvalidRequestError()
  }
  assertInput(objectOf(fields)(value))
  return value as T
}

export function decodeInput(value: string): string {
  try { return decodeURIComponent(value) } catch { throw new InvalidRequestError() }
}
