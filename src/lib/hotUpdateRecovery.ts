import { flushEditorSnapshots } from './editorRecovery'

export type HotUpdateRecoveryStatus = {
  pending: boolean
  snapshotStored: boolean
  documents: string[]
}

let status: HotUpdateRecoveryStatus = { pending: false, snapshotStored: true, documents: [] }
const listeners = new Set<() => void>()
let installed = false

function notify() {
  for (const listener of listeners) listener()
}

export function isHotUpdateRecoveryPending() {
  return status.pending
}

export function getHotUpdateRecoveryStatus() {
  return status
}

export function subscribeHotUpdateRecovery(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function installHotUpdateRecovery() {
  if (installed) return
  installed = true
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault()
    flushHotUpdateRecoverySnapshots()
    window.dispatchEvent(new Event('hba:chunk-load-error'))
  })
}

export function flushHotUpdateRecoverySnapshots() {
  const result = flushEditorSnapshots()
  status = { pending: true, snapshotStored: result.stored, documents: result.documents }
  notify()
  return result.stored
}
