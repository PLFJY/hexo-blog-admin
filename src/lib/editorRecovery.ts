export type SnapshotFlushResult = {
  stored: boolean
  markdown?: string
}

type SnapshotFlush = () => SnapshotFlushResult

const flushers = new Set<SnapshotFlush>()

export function registerEditorSnapshotFlusher(flush: SnapshotFlush) {
  flushers.add(flush)
  return () => {
    flushers.delete(flush)
  }
}

export function flushEditorSnapshots() {
  const documents: string[] = []
  let stored = true
  for (const flush of flushers) {
    try {
      const result = flush()
      stored = result.stored && stored
      if (result.markdown !== undefined) documents.push(result.markdown)
    } catch (error) {
      stored = false
      console.error('Unable to save editor recovery snapshot', error)
    }
  }
  return { stored, documents }
}
