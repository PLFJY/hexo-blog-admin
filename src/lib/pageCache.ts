import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react'

const prefix = 'hba-page-v1:'
const lifetime = 30 * 60 * 1000
const transient = new Set(['syncing', 'refreshing', 'saving', 'deleting', 'batchDeleting', 'batchAction', 'confirmBatchAction', 'openingDraftId', 'deletingDraftId', 'openingRelativeId', 'deletingRelativeId', 'togglingRelativeId', 'userOperation', 'userError', 'refreshError', 'syncMessage', 'message'])

export function clearPageCache() {
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(prefix)) sessionStorage.removeItem(key)
  } catch { /* caching is optional */ }
}

export function readPageCache<T>(key: string): T | undefined {
  try {
    const entry = JSON.parse(sessionStorage.getItem(prefix + key) ?? 'null')
    if (entry && Date.now() - entry.time < lifetime) return entry.value as T
  } catch { /* unavailable or obsolete cache */ }
  return undefined
}

export function writePageCache(key: string, value: unknown) {
  try { sessionStorage.setItem(prefix + key, JSON.stringify({ time: Date.now(), value })) } catch { /* quota/privacy mode */ }
}

/** Preserve equal objects and keyed array members when fresh server data arrives. */
export function reconcileData<T>(previous: T, next: T): T {
  if (Object.is(previous, next)) return previous
  if (!previous || !next || typeof previous !== 'object' || typeof next !== 'object') return next
  if (Array.isArray(previous) && Array.isArray(next)) {
    const identity = (item: unknown) => {
      if (!item || typeof item !== 'object') return undefined
      const record = item as Record<string, unknown>
      return record.id ?? record.relativeId ?? record.key ?? record.username ?? record.draftId
    }
    const byId = new Map(previous.map(item => [identity(item), item]))
    const result = next.map((item, index) => reconcileData(identity(item) === undefined ? previous[index] : byId.get(identity(item)), item))
    return (result.length === previous.length && result.every((item, index) => item === previous[index]) ? previous : result) as T
  }
  if (Array.isArray(previous) || Array.isArray(next)) return next
  const before = previous as Record<string, unknown>
  const after = next as Record<string, unknown>
  const result = Object.fromEntries(Object.keys(after).map(key => [key, reconcileData(before[key], after[key])]))
  return (Object.keys(before).length === Object.keys(after).length && Object.keys(after).every(key => result[key] === before[key]) ? previous : result) as T
}

/** Cache only ready management-page snapshots, never authentication or editor state. */
export function useCachedPageState<T extends { status: string }>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState<T>(() => readPageCache<T>(key) ?? initial)
  useEffect(() => {
    if (state.status !== 'ready') return
    const snapshot = Object.fromEntries(Object.entries(state).filter(([name]) => !transient.has(name)))
    writePageCache(key, snapshot)
  }, [key, state])
  const update: Dispatch<SetStateAction<T>> = useCallback(action => setState(current => reconcileData(current, typeof action === 'function' ? action(current) : action)), [])
  return [state, update]
}
