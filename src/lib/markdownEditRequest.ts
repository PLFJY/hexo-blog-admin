import type { FrontMatterPropertyEdit } from '../shared/frontMatter'

export type MarkdownEditRequest =
  | { id: string; documentKey: string; kind: 'insert'; text: string; anchorId?: string }
  | {
      id: string
      documentKey: string
      kind: 'replace-document'
      markdown: string
      expectedMarkdown: string
      source: 'conflict-resolution' | 'conflict-resolution-cloud' | 'conflict-resolution-local' | 'asset-operation' | 'server-response' | 'external'
    }
  | { id: string; documentKey: string; kind: 'replace-image-path'; oldPath: string; newPath: string }
  | { id: string; documentKey: string; kind: 'replace-front-matter-properties'; edits: FrontMatterPropertyEdit[] }
  | { id: string; documentKey: string; kind: 'replace-all'; replacements: MarkdownTextReplacement[] }

export type MarkdownTextReplacement = { oldText: string; newText: string }

let requestSequence = 0

export function createMarkdownEditRequestId() {
  requestSequence += 1
  const randomPart = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : requestSequence.toString(36)
  return `${Date.now().toString(36)}-${requestSequence.toString(36)}-${randomPart}`
}

export function appendMarkdownEditRequest<T extends { editRequests?: MarkdownEditRequest[] }>(
  state: T,
  request: MarkdownEditRequest,
): T {
  return { ...state, editRequests: [...(state.editRequests ?? []), request] }
}

export function consumeMarkdownEditRequest<T extends { editRequests?: MarkdownEditRequest[] }>(
  state: T,
  id: string,
): T {
  return { ...state, editRequests: (state.editRequests ?? []).filter((request) => request.id !== id) }
}
