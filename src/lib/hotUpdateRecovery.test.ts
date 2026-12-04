// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'

vi.mock('./editorRecovery', () => ({ flushEditorSnapshots: vi.fn() }))

import { flushEditorSnapshots } from './editorRecovery'
import { installHotUpdateRecovery, isHotUpdateRecoveryPending, subscribeHotUpdateRecovery } from './hotUpdateRecovery'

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
    expect(listener).toHaveBeenCalledOnce()
    unsubscribe()
  })
})
