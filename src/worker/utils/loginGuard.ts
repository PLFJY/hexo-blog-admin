import { DurableObject } from 'cloudflare:workers'
import type { WorkerEnv } from '../env'

const WINDOW_MS = 60_000
const ACCOUNT_ATTEMPTS = 15
// Protect the free-tier KV read allowance independently of IPs and usernames.
const KV_DAILY_BUDGET = 5_000
const DAY_MS = 86_400_000

export type LoginReservation = { allowed: true; windowStart: number; sequence: number }
export type LoginAdmission = LoginReservation | { allowed: false; retryAfter: number }

export class LoginGuard extends DurableObject<WorkerEnv> {
  private lastCleanupWindow = -1

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env)
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS accounts (account TEXT PRIMARY KEY, window_start INTEGER NOT NULL, attempts INTEGER NOT NULL, cleared INTEGER NOT NULL)')
    ctx.storage.sql.exec('CREATE INDEX IF NOT EXISTS accounts_window ON accounts(window_start)')
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS budget (id INTEGER PRIMARY KEY CHECK(id = 1), day INTEGER NOT NULL, used INTEGER NOT NULL)')
  }

  // A single named object serializes admission and budget reservations globally.
  // Count in-flight attempts as failures until a successful login clears them.
  reserve(account: string, needsKv: boolean): LoginAdmission {
    const now = Date.now()
    const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS
    const day = Math.floor(now / DAY_MS) * DAY_MS
    const sql = this.ctx.storage.sql

    if (this.lastCleanupWindow !== windowStart) {
      sql.exec('DELETE FROM accounts WHERE window_start < ?', windowStart)
      this.lastCleanupWindow = windowStart
    }

    return this.ctx.storage.transactionSync((): LoginAdmission => {
      const row = sql.exec<{ window_start: number; attempts: number; cleared: number }>(
        'SELECT window_start, attempts, cleared FROM accounts WHERE account = ?', account,
      ).toArray()[0]
      const attempts = row?.window_start === windowStart ? row.attempts : 0
      const cleared = row?.window_start === windowStart ? row.cleared : 0
      if (attempts - cleared >= ACCOUNT_ATTEMPTS) {
        return { allowed: false, retryAfter: Math.max(1, Math.ceil((windowStart + WINDOW_MS - now) / 1000)) }
      }

      if (needsKv) {
        const budget = sql.exec<{ day: number; used: number }>('SELECT day, used FROM budget WHERE id = 1').toArray()[0]
        const used = budget?.day === day ? budget.used : 0
        if (used >= KV_DAILY_BUDGET) {
          return { allowed: false, retryAfter: Math.max(1, Math.ceil((day + DAY_MS - now) / 1000)) }
        }
        sql.exec('INSERT INTO budget (id, day, used) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET day = excluded.day, used = excluded.used', day, used + 1)
      }
      const sequence = attempts + 1
      sql.exec('INSERT INTO accounts (account, window_start, attempts, cleared) VALUES (?, ?, ?, ?) ON CONFLICT(account) DO UPDATE SET window_start = excluded.window_start, attempts = excluded.attempts, cleared = excluded.cleared', account, windowStart, sequence, cleared)
      return { allowed: true, windowStart, sequence }
    })
  }

  succeeded(account: string, reservation: LoginReservation): void {
    // Preserve newer concurrent attempts and never clear a subsequent window.
    this.ctx.storage.sql.exec(
      'UPDATE accounts SET cleared = MAX(cleared, ?) WHERE account = ? AND window_start = ?',
      reservation.sequence, account, reservation.windowStart,
    )
  }
}
