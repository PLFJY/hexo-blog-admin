// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readDraftCloudAutoSaveEnabled, subscribeDraftCloudAutoSavePreference, writeDraftCloudAutoSaveEnabled } from './draftAutoSavePreference'

describe('draft cloud auto-save preference', () => {
  beforeEach(() => localStorage.clear())

  it('defaults to enabled and persists explicit changes', () => {
    expect(readDraftCloudAutoSaveEnabled()).toBe(true)
    expect(writeDraftCloudAutoSaveEnabled(false)).toBe(true)
    expect(readDraftCloudAutoSaveEnabled()).toBe(false)
    expect(writeDraftCloudAutoSaveEnabled(true)).toBe(true)
    expect(readDraftCloudAutoSaveEnabled()).toBe(true)
  })

  it('notifies open editor sessions about same-tab preference changes', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeDraftCloudAutoSavePreference(listener)
    writeDraftCloudAutoSaveEnabled(false)
    expect(listener).toHaveBeenCalledWith(false)
    unsubscribe()
  })
})
