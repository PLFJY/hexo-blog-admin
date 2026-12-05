import { describe, expect, it } from 'vitest'
import { getEditorDocumentStatus } from './editorDocumentStatus'

const labels = {
  conflict: 'conflict',
  busy: 'saving',
  cloudSaved: 'cloud saved',
  unsaved: 'unsaved',
  unsavedLocalSaved: 'unsaved, local copy saved',
  localSaving: 'saving locally',
  recoveryFailed: 'local copy failed',
}

describe('getEditorDocumentStatus', () => {
  it('prioritizes an active conflict and operation over save history', () => {
    expect(getEditorDocumentStatus({ hasConflict: true, busy: 'saving', cloudSaved: true, recovery: 'saved', labels })).toBe('conflict')
    expect(getEditorDocumentStatus({ hasConflict: false, busy: 'saving', cloudSaved: true, recovery: 'saved', labels })).toBe('saving')
  })

  it('reports the current cloud and recovery state instead of an old operation message', () => {
    expect(getEditorDocumentStatus({ hasConflict: false, cloudSaved: true, recovery: 'clean', labels })).toBe('cloud saved')
    expect(getEditorDocumentStatus({ hasConflict: false, cloudSaved: false, recovery: 'pending', labels })).toBe('saving locally')
    expect(getEditorDocumentStatus({ hasConflict: false, cloudSaved: false, recovery: 'saved', labels })).toBe('unsaved, local copy saved')
    expect(getEditorDocumentStatus({ hasConflict: false, cloudSaved: false, recovery: 'failed', labels })).toBe('local copy failed')
    expect(getEditorDocumentStatus({ hasConflict: false, cloudSaved: false, recovery: 'clean', labels })).toBe('unsaved')
  })
})
