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

export function downloadEditorRecoveryDocuments(documents: string[]) {
  if (documents.length === 0) return false
  const text = documents.length === 1
    ? documents[0]!
    : documents.map((markdown, index) => `<!-- Recovery document ${index + 1} -->\n${markdown}`).join('\n\n')
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'hexo-blog-admin-recovery.md'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
  return true
}
