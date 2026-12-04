// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'

vi.mock('./editorRecovery', () => ({ flushEditorSnapshots: vi.fn(() => ({ stored: true, documents: ['# Draft'] })) }))

import { flushEditorSnapshots } from './editorRecovery'
import { flushHotUpdateRecoverySnapshots, getHotUpdateRecoveryStatus, installHotUpdateRecovery, isHotUpdateRecoveryPending, subscribeHotUpdateRecovery } from './hotUpdateRecovery'

describe('hot update recovery', () => {
  it('saves editor snapshots and exposes a user-controlled recovery state', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeHotUpdateRecovery(listener)
    installHotUpdateRecovery()
    const event = new Event('vite:preloadError', { cancelable: true })

    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(flushEditorSnapshots).toHaveBeenCalledOnce()
    expect(isHotUpdateRecoveryPending()).toBe(true)
    expect(getHotUpdateRecoveryStatus()).toMatchObject({ snapshotStored: true, documents: ['# Draft'] })
    expect(listener).toHaveBeenCalledOnce()
    unsubscribe()
  })

  it('keeps refresh blocked when snapshot storage fails and retains exportable text', () => {
    vi.mocked(flushEditorSnapshots).mockReturnValueOnce({ stored: false, documents: ['# Unsaved'] })

    expect(flushHotUpdateRecoverySnapshots()).toBe(false)
    expect(getHotUpdateRecoveryStatus()).toMatchObject({ pending: true, snapshotStored: false, documents: ['# Unsaved'] })
  })
})
