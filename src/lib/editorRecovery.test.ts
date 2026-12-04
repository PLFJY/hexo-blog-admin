import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushEditorSnapshots, registerEditorSnapshotFlusher } from './editorRecovery'

describe('editor snapshot recovery registry', () => {
  const unregister: (() => void)[] = []

  afterEach(() => {
    unregister.splice(0).forEach((dispose) => dispose())
  })

  it('flushes every active editor and releases callbacks on cleanup', () => {
    const first = vi.fn()
    const second = vi.fn()
    unregister.push(registerEditorSnapshotFlusher(first), registerEditorSnapshotFlusher(second))

    flushEditorSnapshots()
    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledOnce()

    unregister.pop()?.()
    flushEditorSnapshots()
    expect(first).toHaveBeenCalledTimes(2)
    expect(second).toHaveBeenCalledOnce()
  })
})
