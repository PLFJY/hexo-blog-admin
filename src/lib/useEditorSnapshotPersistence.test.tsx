// @vitest-environment jsdom

import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readEditorSnapshot, writeEditorSnapshot } from './editorSnapshot'
import { useEditorSnapshotPersistence } from './useEditorSnapshotPersistence'

type Snapshot = Parameters<typeof writeEditorSnapshot>[0]

function Harness({ snapshot, onStatus }: { snapshot: Snapshot | null; onStatus: (status: string) => void }) {
  const latest = useRef<Snapshot | null>(snapshot)
  const { status } = useEditorSnapshotPersistence(latest, snapshot, () => undefined)
  onStatus(status)
  return null
}

describe('editor recovery persistence', () => {
  let container: HTMLDivElement
  let root: Root
  let status = ''

  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    status = ''
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.useRealTimers()
  })

  it('writes during continuous editing when the maximum wait expires', () => {
    let snapshot: Snapshot = { scope: 'source:article', source: 'source', markdown: '# edit 0', baseMarkdown: '# base' }
    const render = () => act(() => root.render(createElement(Harness, { snapshot, onStatus: (value) => { status = value } })))
    render()

    for (let index = 1; index <= 5; index += 1) {
      act(() => vi.advanceTimersByTime(300))
      snapshot = { ...snapshot, markdown: `# edit ${index}` }
      render()
    }
    expect(readEditorSnapshot('source:article')).toEqual({ kind: 'none' })

    act(() => vi.advanceTimersByTime(500))
    expect(readEditorSnapshot('source:article')).toMatchObject({ kind: 'v2', snapshot: { markdown: '# edit 5' } })
    expect(status).toBe('saved')
  })

  it('flushes the current snapshot when the page is hidden or entering page history', () => {
    const snapshot: Snapshot = { scope: 'source:article', source: 'source', markdown: '# current', baseMarkdown: '# base' }
    act(() => root.render(createElement(Harness, { snapshot, onStatus: (value) => { status = value } })))

    act(() => window.dispatchEvent(new Event('pagehide')))
    expect(readEditorSnapshot('source:article')).toMatchObject({ kind: 'v2', snapshot: { markdown: '# current' } })
    expect(status).toBe('saved')
  })

  it('clears pending writes and does not flush a stale snapshot while conflict resolution is active', () => {
    const persisted: Snapshot = { scope: 'source:article', source: 'source', markdown: '# persisted', baseMarkdown: '# base' }
    const pending: Snapshot = { ...persisted, markdown: '# newer but conflicted' }
    expect(writeEditorSnapshot(persisted)).toBe(true)
    act(() => root.render(createElement(Harness, { snapshot: pending, onStatus: () => undefined })))

    act(() => root.render(createElement(Harness, { snapshot: null, onStatus: () => undefined })))
    act(() => window.dispatchEvent(new Event('pagehide')))
    act(() => vi.advanceTimersByTime(2500))

    expect(readEditorSnapshot('source:article')).toMatchObject({ kind: 'v2', snapshot: { markdown: '# persisted' } })
  })
})
