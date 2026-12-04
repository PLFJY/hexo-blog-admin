import { flushEditorSnapshots } from './editorRecovery'

let pending = false
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

export function isHotUpdateRecoveryPending() {
  return pending
}

export function subscribeHotUpdateRecovery(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function installHotUpdateRecovery() {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault()
    flushEditorSnapshots()
    pending = true
    notify()
    window.dispatchEvent(new Event('hba:chunk-load-error'))
  })
}
