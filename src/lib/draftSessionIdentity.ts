const sessionStorageKey = 'hexo-blog-admin:new-draft-session'
const localStorageKey = 'hexo-blog-admin:last-draft-session'
const channelName = 'hexo-blog-admin:draft-session-identity'

type SessionMessage =
  | { type: 'claim'; sessionId: string; requestId: string }
  | { type: 'owned'; sessionId: string; requestId: string }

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

/** Keep the claim channel alive so a copied tab can detect the original owner. */
export function watchTemporaryDraftSession(
  sessionId: string,
  onSettled: (duplicate: boolean) => void,
  settleMs = 300,
) {
  if (typeof BroadcastChannel === 'undefined') {
    const timer = window.setTimeout(() => onSettled(false), settleMs)
    return () => window.clearTimeout(timer)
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
