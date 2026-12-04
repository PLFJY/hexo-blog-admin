import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushEditorSnapshots, registerEditorSnapshotFlusher } from './editorRecovery'

describe('editor snapshot recovery registry', () => {
  const unregister: (() => void)[] = []

  afterEach(() => {
    unregister.splice(0).forEach((dispose) => dispose())
  })

  it('flushes every active editor and releases callbacks on cleanup', () => {
    const first = vi.fn(() => ({ stored: true, markdown: '# first' }))
    const second = vi.fn(() => ({ stored: true, markdown: '# second' }))
    unregister.push(registerEditorSnapshotFlusher(first), registerEditorSnapshotFlusher(second))

    expect(flushEditorSnapshots()).toEqual({ stored: true, documents: ['# first', '# second'] })
    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledOnce()

    unregister.pop()?.()
    expect(flushEditorSnapshots()).toEqual({ stored: true, documents: ['# first'] })
    expect(first).toHaveBeenCalledTimes(2)
    expect(second).toHaveBeenCalledOnce()
  })

  it('reports failed storage while still flushing the remaining editors', () => {
    const failed = vi.fn(() => ({ stored: false, markdown: '# recover me' }))
    const succeeded = vi.fn(() => ({ stored: true }))
    unregister.push(registerEditorSnapshotFlusher(failed), registerEditorSnapshotFlusher(succeeded))

    expect(flushEditorSnapshots()).toEqual({ stored: false, documents: ['# recover me'] })
    expect(succeeded).toHaveBeenCalledOnce()
  })

  it('treats a throwing flusher as a failure and continues', () => {
    const failed = vi.fn(() => { throw new Error('quota') })
    const succeeded = vi.fn(() => ({ stored: true, markdown: '# still flushed' }))
    unregister.push(registerEditorSnapshotFlusher(failed), registerEditorSnapshotFlusher(succeeded))

    expect(flushEditorSnapshots()).toEqual({ stored: false, documents: ['# still flushed'] })
    expect(succeeded).toHaveBeenCalledOnce()
  })
})
