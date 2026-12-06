export type DraftRecord = {
  id: string
  relativeId: string
  sourceRelativeId?: string
  title: string
  markdown: string
  createdAt?: string
  updatedAt: string
  revision: number
}

export type DraftListResponse = {
  drafts: DraftRecord[]
}

export type SaveDraftRequest = {
  relativeId: string
  sourceRelativeId?: string
  title: string
  markdown: string
  expectedRevision?: number
}

export type PublishDraftRequest = {
  draftId: string
  expectedRevision?: number
  operationId?: string
  relativeId?: string
  message?: string
  branch?: string
}

export type PublishDraftResponse = {
  commitSha: string
  relativeId: string
  cleanupPending?: boolean
  draftRetained?: boolean
}

export type BatchDraftAction = 'delete'

export type BatchDraftsRequest = {
  draftIds?: string[]
  drafts?: Array<{ id: string; expectedRevision: number }>
  action: BatchDraftAction
}

export type BatchDraftsResponse = {
  deleted: number
  draftIds: string[]
}
