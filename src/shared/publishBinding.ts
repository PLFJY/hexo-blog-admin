type PublishAssetVersion = { key: string; finalRepoPath: string; size: number; contentType?: string }

export async function createAssetFingerprint(assets: PublishAssetVersion[]): Promise<string> {
  const stableAssets = [...assets]
    .map((asset) => [asset.key, asset.finalRepoPath, asset.size, asset.contentType ?? ''])
    .sort((left, right) => String(left[0]).localeCompare(String(right[0])))
  return sha256(JSON.stringify(stableAssets))
}

export async function createPublishBinding(input: {
  operationKind: 'draft' | 'source-post'
  repository: string
  branch: string
  documentId: string
  generationId: string
  revision: number
  relativeId: string
  markdown: string
  sourceRevision?: string
  assetFingerprint: string
}): Promise<string> {
  return sha256(JSON.stringify({
    operationKind: input.operationKind,
    repository: input.repository,
    branch: input.branch,
    documentId: input.documentId,
    generationId: input.generationId,
    revision: input.revision,
    relativeId: input.relativeId,
    sourceRevision: input.sourceRevision ?? '',
    assetFingerprint: input.assetFingerprint,
    markdown: input.markdown,
  }))
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
