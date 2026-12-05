export type EditorRecoveryStatus = 'clean' | 'pending' | 'saved' | 'failed'

export type EditorDocumentStatusLabels = {
  conflict: string
  busy?: string
  cloudSaved: string
  unsaved: string
  unsavedLocalSaved: string
  localSaving: string
  recoveryFailed: string
}

export function getEditorDocumentStatus(options: {
  hasConflict: boolean
  busy?: string
  cloudSaved: boolean
  recovery: EditorRecoveryStatus
  labels: EditorDocumentStatusLabels
}) {
  const { hasConflict, busy, cloudSaved, recovery, labels } = options
  if (hasConflict) return labels.conflict
  if (busy) return busy
  if (cloudSaved) return labels.cloudSaved
  if (recovery === 'failed') return labels.recoveryFailed
  if (recovery === 'pending') return labels.localSaving
  if (recovery === 'saved') return labels.unsavedLocalSaved
  return labels.unsaved
}
