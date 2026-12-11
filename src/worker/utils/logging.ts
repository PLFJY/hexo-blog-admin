import type { WorkerEnv } from '../env'

// Only log controlled diagnostic categories and stack locations. Exception
// messages and arbitrary Error properties may contain request data or secrets.
export function logInternalError(error: unknown, env: WorkerEnv, operation: string): void {
  const message = error instanceof Error ? error.message : ''
  const category = /KV.*limit exceeded/i.test(message) ? 'KV_LIMIT_EXCEEDED'
    : /no such table/i.test(message) ? 'D1_MISSING_TABLE'
    : /D1/i.test(message) ? 'D1_ERROR'
    : /KV/i.test(message) ? 'KV_ERROR'
    : /R2/i.test(message) ? 'R2_ERROR'
    : /fetch|network|timeout/i.test(message) ? 'UPSTREAM_ERROR'
    : error instanceof TypeError ? 'TYPE_ERROR'
    : error instanceof SyntaxError ? 'SYNTAX_ERROR'
    : 'UNEXPECTED_ERROR'
  const secrets = [env.ADMIN_PASSWORD, env.GITHUB_TOKEN].filter((value): value is string => Boolean(value))
  const stack = error instanceof Error ? (error.stack ?? '').split('\n').slice(1, 13)
    .map(line => line.trim())
    .filter(line => /^at\s/.test(line) && !secrets.some(secret => line.includes(secret)))
    .map(line => line.replace(/(?:https?:\/\/|data:)[^\s)]+/g, '[url]')) : []
  console.error('Worker internal error', { operation, category, stack })
}
