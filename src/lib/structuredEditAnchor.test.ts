import { ChangeSet } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { mapStructuredEditAnchor } from './structuredEditAnchor'

describe('mapStructuredEditAnchor', () => {
  it('maps a target when edits are outside its range', () => {
    const changes = ChangeSet.of([{ from: 0, to: 0, insert: 'prefix ' }], 20)
    expect(mapStructuredEditAnchor({ from: 8, to: 12 }, changes)).toEqual({ from: 15, to: 19 })
  })

  it('marks insertions at the target and overlapping replacements as conflicts', () => {
    const insertion = ChangeSet.of([{ from: 10, to: 10, insert: 'x' }], 20)
    expect(mapStructuredEditAnchor({ from: 10, to: 15 }, insertion)).toEqual({ from: 10, to: 16, conflicted: true })

    const replacement = ChangeSet.of([{ from: 12, to: 14, insert: 'changed' }], 20)
    expect(mapStructuredEditAnchor({ from: 10, to: 15 }, replacement)).toEqual({ from: 10, to: 20, conflicted: true })
  })

  it('maps a replaced selection to its new end so async inserts can preserve that edit', () => {
    const changes = ChangeSet.of([{ from: 10, to: 15, insert: 'new text' }], 20)
    expect(mapStructuredEditAnchor({ from: 10, to: 15 }, changes)).toEqual({ from: 10, to: 18, conflicted: true })

    const laterEdit = ChangeSet.of([{ from: 0, to: 0, insert: 'prefix ' }], 23)
    expect(mapStructuredEditAnchor({ from: 10, to: 18, conflicted: true }, laterEdit)).toEqual({ from: 17, to: 25, conflicted: true })
  })
})
