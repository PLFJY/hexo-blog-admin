import { describe, expect, it } from 'vitest'
import {
  appendMarkdownEditRequest,
  consumeMarkdownEditRequest,
  createMarkdownEditRequestId,
} from './markdownEditRequest'

describe('markdown edit request queue', () => {
  it('keeps rapid requests ordered and consumes only the acknowledged request', () => {
    const firstId = createMarkdownEditRequestId()
    const secondId = createMarkdownEditRequestId()
    expect(firstId).not.toBe(secondId)

    const initial = { status: 'ready' as const, editRequests: [] as import('./markdownEditRequest').MarkdownEditRequest[] }
    const withFirst = appendMarkdownEditRequest(initial, {
      id: firstId,
      documentKey: 'draft:one',
      kind: 'insert',
      text: 'first',
    })
    const withBoth = appendMarkdownEditRequest(withFirst, {
      id: secondId,
      documentKey: 'draft:one',
      kind: 'insert',
      text: 'second',
    })

    expect(withBoth.editRequests?.map((request) => request.id)).toEqual([firstId, secondId])
    expect(consumeMarkdownEditRequest(withBoth, firstId).editRequests?.map((request) => request.id)).toEqual([secondId])
  })
})
