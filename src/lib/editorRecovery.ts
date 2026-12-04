type SnapshotFlush = () => void

const flushers = new Set<SnapshotFlush>()

export function registerEditorSnapshotFlusher(flush: SnapshotFlush) {
  flushers.add(flush)
  return () => {
    flushers.delete(flush)
  }
}

export function flushEditorSnapshots() {
  for (const flush of flushers) {
    try {
      flush()
    } catch (error) {
      console.error('Unable to save editor recovery snapshot', error)
    }
  }
}
