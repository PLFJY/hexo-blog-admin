// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteEditorSnapshot, readEditorSnapshot, writeEditorSnapshot } from './editorSnapshot'

describe('editor snapshots', () => {
  beforeEach(() => localStorage.clear())

  it('round-trips draft metadata while accepting older v2 snapshots without it', () => {
    const draftMetadata = { relativeId: 'notes/recovered', sourceRelativeId: 'notes/original', title: 'Recovered title' }
    const baseDraftMetadata = { relativeId: 'notes/original', title: 'Original title' }
    expect(writeEditorSnapshot({
      scope: 'draft:new',
      source: 'draft',
      markdown: '# local',
      baseMarkdown: '# base',
      draftMetadata,
      baseDraftMetadata,
    })).toBe(true)
    expect(readEditorSnapshot('draft:new')).toMatchObject({
      kind: 'v2',
      snapshot: { draftMetadata, baseDraftMetadata },
    })

    localStorage.setItem('editor-snapshot:draft:old', JSON.stringify({
      version: 2,
      scope: 'draft:old',
      source: 'draft',
      markdown: '# old',
      updatedAt: new Date().toISOString(),
      baseMarkdown: '# base',
      baseHash: '0000000000000000',
    }))
    const oldSnapshot = readEditorSnapshot('draft:old')
    expect(oldSnapshot).toMatchObject({ kind: 'v2', snapshot: { markdown: '# old' } })
    if (oldSnapshot.kind === 'v2') expect(oldSnapshot.snapshot.draftMetadata).toBeUndefined()
  })

  it('reports unavailable local storage and removes snapshots on request', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    expect(writeEditorSnapshot({ scope: 'draft:new', source: 'draft', markdown: '# local', baseMarkdown: '# base' })).toBe(false)
    vi.restoreAllMocks()
    writeEditorSnapshot({ scope: 'draft:new', source: 'draft', markdown: '# local', baseMarkdown: '# base' })
    expect(deleteEditorSnapshot('draft:new')).toBe(true)
    expect(readEditorSnapshot('draft:new')).toEqual({ kind: 'none' })
  })

  it('reports when local storage refuses to remove a recovery snapshot', () => {
    writeEditorSnapshot({ scope: 'draft:blocked', source: 'draft', markdown: '# local', baseMarkdown: '# base' })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked') })

    expect(deleteEditorSnapshot('draft:blocked')).toBe(false)
    expect(readEditorSnapshot('draft:blocked')).toMatchObject({ kind: 'v2', snapshot: { markdown: '# local' } })
    vi.restoreAllMocks()
  })
})
