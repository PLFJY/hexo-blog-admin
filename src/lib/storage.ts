export function safeGetLocalStorage(key: string) {
  try {
    if (typeof window === 'undefined') return null
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function safeSetLocalStorage(key: string, value: string) {
  try {
    if (typeof window === 'undefined') return false
    window.localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function safeRemoveLocalStorage(key: string) {
  try {
    if (typeof window === 'undefined') return false
    window.localStorage.removeItem(key)
    return true
  } catch {
    // Some browser privacy modes or extension sandboxes block localStorage.
    return false
  }
}
