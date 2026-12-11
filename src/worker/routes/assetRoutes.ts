import type { WorkerEnv } from '../env'
import type { AssetCacheGroup, DeleteAssetCacheRequest, DraftAssetManifest } from '../../shared/assetTypes'
import {
  getDraftAsset,
  getDraftAssetManifest,
  putDraftAsset,
  deleteDraftAsset,
  renameDraftAsset,
  listDraftAssetManifests,
  deleteDraftAssets,
} from '../services/d1/d1DraftAssets'
import { withDraftAssetManifestPublicUrls, withDraftAssetMutationPublicUrls } from '../services/assets/publicDraftAssetUrl'
import { AssetNameTakenError } from '../services/assets/assetUsage'
import { DraftConflictError } from '../services/d1/d1Drafts'
import { requireConfig } from '../utils/config'
import { ImageExtensionChangeError } from '../utils/pathSafety'
import { json } from '../utils/response'
import { readJson, nonempty, stringValue, optional, oneOf, arrayOf, decodeInput, InvalidRequestError } from '../utils/input'

type JsonAssetUploadRequest = {
  draftId?: string
  expectedGenerationId?: string
  targetType?: 'draft' | 'source-post'
  relativeId?: string
  filename?: string
  contentType?: string
  contentBase64?: string
}

type RenameAssetRequest = {
  key?: string
  filename?: string
}

const base64ToArrayBuffer = (base64: string) => {
  let binary: string
  try { binary = atob(base64) } catch { throw new InvalidRequestError() }
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes.buffer
}

const manifestToAssetCacheGroup = (manifest: DraftAssetManifest): AssetCacheGroup => ({
  draftId: manifest.draftId,
  relativeId: manifest.relativeId,
  assets: manifest.assets,
  count: manifest.assets.length,
  totalSize: manifest.assets.reduce((sum, asset) => sum + (asset.size || 0), 0),
  updatedAt: manifest.updatedAt,
})

async function uploadDraftAssetResponse(env: WorkerEnv, options: Parameters<typeof putDraftAsset>[1]): Promise<Response> {
  try {
    return json(
      withDraftAssetMutationPublicUrls(env, await putDraftAsset(env, options)),
      { status: 201 },
    )
  } catch (error) {
    if (error instanceof DraftConflictError) {
      return json({ error: 'CONFLICT', code: error.code, message: error.message }, { status: 409 })
    }
    throw error
  }
}

export async function handleAssets(env: WorkerEnv, request: Request): Promise<Response> {
  const url = new URL(request.url)
  const draftId = url.searchParams.get('draftId')
  const relativeId = url.searchParams.get('relativeId') ?? draftId ?? ''

  if (request.method === 'GET') {
    if (!draftId) {
      const manifests = (await listDraftAssetManifests(env)).map((manifest) => withDraftAssetManifestPublicUrls(env, manifest))
      return json({
        groups: manifests.map(manifestToAssetCacheGroup),
      })
    }
    const manifest = await getDraftAssetManifest(env, draftId, relativeId)
    return json({ manifest: withDraftAssetManifestPublicUrls(env, manifest) })
  }

  if (request.method === 'POST') {
    if (request.headers.get('content-type')?.includes('application/json')) {
      const body = await readJson<JsonAssetUploadRequest>(request, {
        filename: nonempty, relativeId: nonempty, contentBase64: nonempty,
        draftId: optional(stringValue), expectedGenerationId: optional(nonempty),
        targetType: optional(oneOf('draft', 'source-post')), contentType: optional(stringValue),
      })
      if (!body.filename || !body.relativeId || !body.contentBase64) {
        return json({ error: 'BAD_REQUEST', message: 'filename, relativeId and contentBase64 are required' }, { status: 400 })
      }

      return uploadDraftAssetResponse(env, {
        postsDir: requireConfig(env).POSTS_DIR,
        draftId: body.draftId,
        expectedGenerationId: body.expectedGenerationId,
        targetType: body.targetType,
        relativeId: body.relativeId,
        filename: body.filename,
        contentType: body.contentType ?? 'application/octet-stream',
        body: base64ToArrayBuffer(body.contentBase64),
      })
    }

    const headerFilename = request.headers.get('x-asset-filename')
    const headerRelativeId = request.headers.get('x-post-relative-id')
    const headerDraftId = request.headers.get('x-draft-id')
    if (headerFilename && headerRelativeId) {
      const filename = decodeInput(headerFilename)
      const postRelativeId = decodeInput(headerRelativeId)
      if (!filename || !postRelativeId) {
        return json({ error: 'BAD_REQUEST', message: 'filename and relativeId are required' }, { status: 400 })
      }

      return uploadDraftAssetResponse(env, {
        postsDir: requireConfig(env).POSTS_DIR,
        draftId: headerDraftId ? decodeInput(headerDraftId) : undefined,
        relativeId: postRelativeId,
        filename,
        contentType: request.headers.get('content-type') ?? 'application/octet-stream',
        body: await request.arrayBuffer(),
      })
    }

    let formData: FormData
    try { formData = await request.formData() } catch { throw new InvalidRequestError() }
    const file = formData.get('file')
    const postRelativeId = formData.get('relativeId')
    const postDraftId = formData.get('draftId')
    if (typeof postRelativeId !== 'string' || (postDraftId !== null && typeof postDraftId !== 'string')) throw new InvalidRequestError()
    if (!(file instanceof File) || !postRelativeId) {
      return json({ error: 'BAD_REQUEST', message: 'file and relativeId are required' }, { status: 400 })
    }

    return uploadDraftAssetResponse(env, {
      postsDir: requireConfig(env).POSTS_DIR,
      draftId: postDraftId || undefined,
      relativeId: postRelativeId,
      filename: file.name,
      contentType: file.type,
      body: await file.arrayBuffer(),
    })
  }

  if (request.method === 'DELETE') {
    const key = url.searchParams.get('key')
    if (!key) return json({ error: 'BAD_REQUEST', message: 'key is required' }, { status: 400 })
    return json(await deleteDraftAsset(env, key))
  }

  return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
}

export async function handleAssetRename(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
  const body = await readJson<RenameAssetRequest>(request, { key: nonempty, filename: nonempty })
  if (!body.key || !body.filename) return json({ error: 'BAD_REQUEST', message: 'key and filename are required' }, { status: 400 })
  try {
    return json(withDraftAssetMutationPublicUrls(env, await renameDraftAsset(env, body.key, body.filename, requireConfig(env).POSTS_DIR)))
  } catch (error) {
    if (error instanceof ImageExtensionChangeError) {
      return json({ error: 'BAD_REQUEST', message: error.message }, { status: 400 })
    }
    if (error instanceof AssetNameTakenError) {
      return json({ error: 'CONFLICT', message: error.message }, { status: 409 })
    }
    throw error
  }
}

export async function handleAssetCache(env: WorkerEnv, request: Request): Promise<Response> {
  if (request.method === 'GET') {
    const manifests = (await listDraftAssetManifests(env)).map((manifest) => withDraftAssetManifestPublicUrls(env, manifest))
    return json({
      groups: manifests.map(manifestToAssetCacheGroup),
    })
  }
  if (request.method === 'DELETE') {
    const body = await readJson<DeleteAssetCacheRequest>(request, { keys: optional(arrayOf(nonempty)), draftIds: optional(arrayOf(nonempty)) })
    return json(await deleteDraftAssets(env, body))
  }
  return json({ error: 'METHOD_NOT_ALLOWED' }, { status: 405 })
}

export async function handleAssetBlob(env: WorkerEnv, request: Request): Promise<Response> {
  const key = new URL(request.url).searchParams.get('key')
  if (!key) return json({ error: 'BAD_REQUEST', message: 'key is required' }, { status: 400 })
  const object = await getDraftAsset(env, key)
  if (!object) return json({ error: 'NOT_FOUND' }, { status: 404 })

  return new Response(object.body, {
    headers: {
      'content-type': object.contentType,
      'cache-control': 'private, max-age=60',
    },
  })
}
