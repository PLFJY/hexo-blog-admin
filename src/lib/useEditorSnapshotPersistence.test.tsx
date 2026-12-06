// @vitest-environment jsdom

import { act, createElement, StrictMode, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readEditorSnapshot, writeEditorSnapshot } from './editorSnapshot'
import { useEditorSnapshotPersistence } from './useEditorSnapshotPersistence'

type Snapshot = Parameters<typeof writeEditorSnapshot>[0]

function Harness({ snapshot, scope, onStatus }: { snapshot: Snapshot | null; scope?: string; onStatus: (status: string) => void }) {
  const latest = useRef<Snapshot | null>(snapshot)
  const { status } = useEditorSnapshotPersistence(latest, snapshot, () => undefined, scope)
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

  it('keeps the recovery debounce stable across equal snapshots and StrictMode replay', () => {
    const snapshot: Snapshot = { scope: 'source:article', source: 'source', markdown: '# current', baseMarkdown: '# base' }
    const render = (value: Snapshot) => act(() => root.render(createElement(StrictMode, null,
      createElement(Harness, { snapshot: value, onStatus: (nextStatus) => { status = nextStatus } }),
    )))

    render(snapshot)
    act(() => vi.advanceTimersByTime(300))
    render({ ...snapshot })
    act(() => vi.advanceTimersByTime(200))

    expect(readEditorSnapshot(snapshot.scope)).toMatchObject({ kind: 'v2', snapshot: { markdown: snapshot.markdown } })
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

  it('persists the previous document before switching snapshot scopes', () => {
    const first: Snapshot = { scope: 'source:first', source: 'source', markdown: '# first latest', baseMarkdown: '# first base' }
    const second: Snapshot = { scope: 'source:second', source: 'source', markdown: '# second', baseMarkdown: '# second base' }
    act(() => root.render(createElement(Harness, { snapshot: first, scope: first.scope, onStatus: () => undefined })))

    act(() => root.render(createElement(Harness, { snapshot: second, scope: second.scope, onStatus: () => undefined })))

    expect(readEditorSnapshot(first.scope)).toMatchObject({ kind: 'v2', snapshot: { markdown: first.markdown } })
  })
})
