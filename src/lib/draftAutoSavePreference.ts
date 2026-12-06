import { safeGetLocalStorage, safeSetLocalStorage } from './storage'

const storageKey = 'hexo-blog-admin:draft-cloud-autosave'
const changeEvent = 'hba:draft-cloud-autosave-change'

export function readDraftCloudAutoSaveEnabled() {
  return safeGetLocalStorage(storageKey) !== 'false'
}

export function writeDraftCloudAutoSaveEnabled(enabled: boolean) {
  const saved = safeSetLocalStorage(storageKey, enabled ? 'true' : 'false')
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(changeEvent, { detail: enabled }))
  return saved
}

export function subscribeDraftCloudAutoSavePreference(listener: (enabled: boolean) => void) {
  if (typeof window === 'undefined') return () => undefined
  const onChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail
    if (typeof detail === 'boolean') listener(detail)
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey) listener(event.newValue !== 'false')
  }
  window.addEventListener(changeEvent, onChange)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(changeEvent, onChange)
    window.removeEventListener('storage', onStorage)
  }
}
