const sessionStorageKey = 'hexo-blog-admin:new-draft-session'
const localStorageKey = 'hexo-blog-admin:last-draft-session'
const channelName = 'hexo-blog-admin:draft-session-identity'
const ownerLeasePrefix = 'hexo-blog-admin:draft-session-owner:'
const ownerLeaseExpiryMs = 30_000
const ownerHeartbeatMs = 5_000

type SessionMessage =
  | { type: 'claim'; sessionId: string; requestId: string }
  | { type: 'owned'; sessionId: string; requestId: string }

type SessionOwnerLease = {
  ownerId: string
  createdAt: number
  updatedAt: number
}

function createId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

export function createTemporaryDraftSessionId(forceNew = false) {
  let existing: string | null = null
  try {
    existing = window.sessionStorage.getItem(sessionStorageKey)
  } catch {
    // Use the persistent fallback below when per-tab storage is unavailable.
  }
  if (existing && !forceNew) return existing

  if (!forceNew) {
    try {
      const remembered = window.localStorage.getItem(localStorageKey)
      if (remembered) {
        try { window.sessionStorage.setItem(sessionStorageKey, remembered) } catch { /* local storage still enables recovery */ }
        return remembered
      }
    } catch {
      // Storage can be blocked by privacy settings; this tab still gets an isolated identity.
    }
  }

  const id = createId()
  try { window.sessionStorage.setItem(sessionStorageKey, id) } catch { /* local storage may still work */ }
  try { window.localStorage.setItem(localStorageKey, id) } catch { /* recovery remains available for this tab */ }
  return id
}

function sessionOwnerKey(sessionId: string, ownerId: string) {
  return `${ownerLeasePrefix}${encodeURIComponent(sessionId)}:${ownerId}`
}

function activeSessionOwners(sessionId: string, now: number): SessionOwnerLease[] | undefined {
  const prefix = `${ownerLeasePrefix}${encodeURIComponent(sessionId)}:`
  try {
    const owners: SessionOwnerLease[] = []
    const expiredKeys: string[] = []
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index)
      if (!key?.startsWith(prefix)) continue
      const raw = window.localStorage.getItem(key)
      if (!raw) {
        expiredKeys.push(key)
        continue
      }
      try {
        const lease = JSON.parse(raw) as Partial<SessionOwnerLease>
        if (typeof lease.ownerId !== 'string' || !Number.isFinite(lease.createdAt) || !Number.isFinite(lease.updatedAt)) {
          expiredKeys.push(key)
        } else if (now - Number(lease.updatedAt) > ownerLeaseExpiryMs) {
          expiredKeys.push(key)
        } else {
          owners.push({ ownerId: lease.ownerId, createdAt: Number(lease.createdAt), updatedAt: Number(lease.updatedAt) })
        }
      } catch {
        expiredKeys.push(key)
      }
    }
    expiredKeys.forEach((key) => window.localStorage.removeItem(key))
    return owners
  } catch {
    return undefined
  }
}

function watchTemporaryDraftSessionWithoutBroadcastChannel(
  sessionId: string,
  onSettled: (duplicate: boolean) => void,
  settleMs: number,
) {
  const ownerId = createId()
  const key = sessionOwnerKey(sessionId, ownerId)
  const createdAt = Date.now()
  let closed = false
  let duplicate = false
  const refreshLease = () => {
    if (closed || duplicate) return
    try {
      window.localStorage.setItem(key, JSON.stringify({ ownerId, createdAt, updatedAt: Date.now() } satisfies SessionOwnerLease))
    } catch {
      // Storage may be unavailable; the per-tab session id remains usable for recovery.
    }
  }
  const releaseLease = () => {
    try {
      window.localStorage.removeItem(key)
    } catch {
      // A stale lease expires automatically if storage cannot be cleared.
    }
  }

  refreshLease()
  const heartbeat = window.setInterval(refreshLease, ownerHeartbeatMs)
  const timer = window.setTimeout(() => {
    if (closed) return
    const owners = activeSessionOwners(sessionId, Date.now())
    if (owners) {
      const firstOwner = [...owners, { ownerId, createdAt, updatedAt: Date.now() }]
        .sort((left, right) => left.createdAt - right.createdAt || left.ownerId.localeCompare(right.ownerId))[0]
      duplicate = firstOwner?.ownerId !== ownerId
    }
    if (duplicate) releaseLease()
    onSettled(duplicate)
  }, settleMs)

  return () => {
    closed = true
    window.clearTimeout(timer)
    window.clearInterval(heartbeat)
    releaseLease()
  }
}

/** Keep the claim channel alive so a copied tab can detect the original owner. */
export function watchTemporaryDraftSession(
  sessionId: string,
  onSettled: (duplicate: boolean) => void,
  settleMs = 300,
) {
  if (typeof BroadcastChannel === 'undefined') {
    return watchTemporaryDraftSessionWithoutBroadcastChannel(sessionId, onSettled, settleMs)
  }

  const channel = new BroadcastChannel(channelName)
  const requestId = createId()
  let duplicate = false
  let settled = false

  channel.onmessage = (event: MessageEvent<SessionMessage>) => {
    const message = event.data
    if (!message || message.sessionId !== sessionId) return
    if (message.type === 'claim') {
      channel.postMessage({ type: 'owned', sessionId, requestId: message.requestId } satisfies SessionMessage)
    } else if (!settled && message.requestId === requestId) {
      duplicate = true
    }
  }

  channel.postMessage({ type: 'claim', sessionId, requestId } satisfies SessionMessage)
  const timer = window.setTimeout(() => {
    settled = true
    onSettled(duplicate)
  }, settleMs)

  return () => {
    window.clearTimeout(timer)
    channel.close()
  }
}
