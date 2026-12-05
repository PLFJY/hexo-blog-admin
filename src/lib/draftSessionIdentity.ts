const sessionStorageKey = 'hexo-blog-admin:new-draft-session'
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
  try {
    const existing = window.sessionStorage.getItem(sessionStorageKey)
    if (existing && !forceNew) return existing
    const id = createId()
    window.sessionStorage.setItem(sessionStorageKey, id)
    return id
  } catch {
    return createId()
  }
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
