import { describe, expect, it } from 'vitest'
import { decideDraftMetadataRecovery } from './editorConflict'

const base = { relativeId: 'posts/old', title: 'Old title' }

describe('draft metadata recovery conflicts', () => {
  it('restores local fields when the cloud metadata still matches the snapshot base', () => {
    const local = { relativeId: 'posts/new', title: 'New title' }
    expect(decideDraftMetadataRecovery({ cloud: base, local, base })).toEqual({ kind: 'use-local', metadata: local })
  })

  it('uses the cloud when local metadata is unchanged or already matches it', () => {
    expect(decideDraftMetadataRecovery({ cloud: base, local: base, base })).toEqual({ kind: 'use-cloud' })
    const changed = { relativeId: 'posts/new', title: 'New title' }
    expect(decideDraftMetadataRecovery({ cloud: changed, local: changed, base })).toEqual({ kind: 'use-cloud' })
  })

  it('asks for a conflict decision when both copies changed metadata differently', () => {
    const cloud = { relativeId: 'posts/cloud', title: 'Cloud title' }
    const local = { relativeId: 'posts/local', title: 'Local title' }
    expect(decideDraftMetadataRecovery({ cloud, local, base })).toEqual({ kind: 'conflict', cloud, local })
  })

  it('accepts snapshots from before metadata recovery was added', () => {
    expect(decideDraftMetadataRecovery({ cloud: base, base })).toEqual({ kind: 'use-cloud' })
  })
})
