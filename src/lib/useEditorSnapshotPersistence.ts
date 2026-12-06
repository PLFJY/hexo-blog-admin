import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { registerEditorSnapshotFlusher } from './editorRecovery'
import { deleteEditorSnapshot, writeEditorSnapshot } from './editorSnapshot'

type EditorSnapshotInput = Parameters<typeof writeEditorSnapshot>[0]

function sameDraftMetadata(left?: EditorSnapshotInput['draftMetadata'], right?: EditorSnapshotInput['draftMetadata']) {
  return left?.relativeId === right?.relativeId
    && left?.sourceRelativeId === right?.sourceRelativeId
    && left?.title === right?.title
}

function sameSnapshotKey(left: EditorSnapshotInput | null, right: EditorSnapshotInput | null) {
  if (left === right) return true
  if (!left || !right) return false
  if (left.scope !== right.scope || left.source !== right.source || left.markdown !== right.markdown || left.baseMarkdown !== right.baseMarkdown) return false
  return left.source === 'draft'
    ? right.source === 'draft'
      && sameDraftMetadata(left.draftMetadata, right.draftMetadata)
      && sameDraftMetadata(left.baseDraftMetadata, right.baseDraftMetadata)
    : left.baseRevision === right.baseRevision
}

function snapshotIsClean(snapshot: EditorSnapshotInput) {
  if (snapshot.markdown !== snapshot.baseMarkdown) return false
  if (snapshot.source !== 'draft' || !snapshot.draftMetadata || !snapshot.baseDraftMetadata) return true
  return snapshot.draftMetadata.relativeId === snapshot.baseDraftMetadata.relativeId &&
    snapshot.draftMetadata.sourceRelativeId === snapshot.baseDraftMetadata.sourceRelativeId &&
    snapshot.draftMetadata.title === snapshot.baseDraftMetadata.title
}

export function useEditorSnapshotPersistence(
  snapshotRef: { current: EditorSnapshotInput | null },
  snapshot: EditorSnapshotInput | null,
  onFailure: () => void,
  expectedScope?: string,
) {
  const [saveResult, setSaveResult] = useState<{ snapshot: EditorSnapshotInput; status: 'saved' | 'failed' } | null>(null)
  const failureRef = useRef(onFailure)
  const mountedRef = useRef(false)
  const debounceTimerRef = useRef<number | undefined>(undefined)
  const maxWaitTimerRef = useRef<number | undefined>(undefined)
  const maxWaitScopeRef = useRef<string | undefined>(undefined)
  const scheduledSnapshotRef = useRef<EditorSnapshotInput | null>(null)
  const hasSnapshot = snapshot !== null
  const snapshotScope = snapshot?.scope

  useLayoutEffect(() => {
    const previous = snapshotRef.current
    const nextScope = expectedScope ?? snapshot?.scope ?? previous?.scope
    if (previous && previous.scope !== nextScope) {
      const stored = snapshotIsClean(previous)
        ? deleteEditorSnapshot(previous.scope)
        : writeEditorSnapshot(previous)
      if (!stored) failureRef.current()
    }
    snapshotRef.current = snapshot
  }, [expectedScope, snapshot, snapshotRef])

  const clearTimers = useCallback(() => {
    if (debounceTimerRef.current !== undefined) window.clearTimeout(debounceTimerRef.current)
    if (maxWaitTimerRef.current !== undefined) window.clearTimeout(maxWaitTimerRef.current)
    debounceTimerRef.current = undefined
    maxWaitTimerRef.current = undefined
  }, [])

  const flush = useCallback(() => {
    clearTimers()
    const latest = snapshotRef.current
    if (!latest) return { stored: true }
    const clean = snapshotIsClean(latest)
    const stored = clean ? deleteEditorSnapshot(latest.scope) : writeEditorSnapshot(latest)
    if (mountedRef.current && !clean) setSaveResult({ snapshot: latest, status: stored ? 'saved' : 'failed' })
    if (!stored) failureRef.current()
    return { stored, markdown: latest.markdown }
  }, [clearTimers, snapshotRef])

  useEffect(() => {
    failureRef.current = onFailure
  }, [onFailure])

  useEffect(() => {
    mountedRef.current = true
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    const unregister = registerEditorSnapshotFlusher(flush)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('pagehide', flush)
    return () => {
      mountedRef.current = false
      flush()
      unregister()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('pagehide', flush)
    }
  }, [flush])

  useEffect(() => {
    const sameAsScheduled = sameSnapshotKey(scheduledSnapshotRef.current, snapshot)
    const noPendingTimers = debounceTimerRef.current === undefined && maxWaitTimerRef.current === undefined
    const savedForCurrentSnapshot = saveResult !== null && sameSnapshotKey(saveResult.snapshot, snapshot)
    const strictModeReplayNeedsTimer = sameAsScheduled && hasSnapshot && noPendingTimers
      && !snapshotIsClean(snapshot) && !savedForCurrentSnapshot
    if (sameAsScheduled && !strictModeReplayNeedsTimer) return undefined

    scheduledSnapshotRef.current = snapshot
    if (!hasSnapshot) {
      clearTimers()
      maxWaitScopeRef.current = undefined
      return undefined
    }
    if (snapshotIsClean(snapshot)) {
      clearTimers()
      maxWaitScopeRef.current = undefined
      return undefined
    }
    if (maxWaitScopeRef.current !== snapshotScope) {
      if (maxWaitTimerRef.current !== undefined) window.clearTimeout(maxWaitTimerRef.current)
      maxWaitTimerRef.current = undefined
      maxWaitScopeRef.current = snapshotScope
    }
    if (debounceTimerRef.current !== undefined) window.clearTimeout(debounceTimerRef.current)
    debounceTimerRef.current = window.setTimeout(flush, 450)
    if (maxWaitTimerRef.current === undefined) maxWaitTimerRef.current = window.setTimeout(flush, 2000)
    return undefined
  }, [clearTimers, flush, hasSnapshot, saveResult, snapshot, snapshotScope])

  const status: 'clean' | 'pending' | 'saved' | 'failed' = !snapshot || snapshotIsClean(snapshot)
    ? 'clean'
    : saveResult && sameSnapshotKey(saveResult.snapshot, snapshot) ? saveResult.status : 'pending'

  return { flush, status }
}
