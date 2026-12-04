import { buildApiUrl } from './apiClient'
import type { PublicConfigResponse } from '../shared/apiTypes'
import type { DraftAsset } from '../shared/assetTypes'
import type { PostAsset } from '../shared/postTypes'

type ResolveMarkdownResourceOptions = {
  src: string
  relativeId: string
  publicConfig?: PublicConfigResponse
  assets?: DraftAsset[]
  sourceAssets?: PostAsset[]
  assetObjectUrls?: Record<string, string>
  debugPublicUrl?: boolean
}

export type ResolvedMarkdownResourceUrl = string | {
  url: string
  publicAsset?: boolean
  fallbackUrl?: string
  resolved?: boolean
  trustedLocalUrl?: boolean
  trustedFallbackUrl?: boolean
}

const isSpecialUrl = (src: string) =>
  /^(https?:)?\/\//.test(src) || /^(mailto|tel|data):/i.test(src) || src.startsWith('#')

const isConfiguredAssetPublicUrl = (publicConfig: PublicConfigResponse | undefined, url: string) => {
  const base = publicConfig?.BLOG_ASSET_PUBLIC_URL?.trim().replace(/\/+$/g, '')
  return Boolean(base && (url === base || url.startsWith(`${base}/`)))
}

const buildConfiguredAssetFallbackUrl = (publicConfig: PublicConfigResponse | undefined, url: string) => {
  const base = publicConfig?.BLOG_ASSET_PUBLIC_URL?.trim().replace(/\/+$/g, '')
  if (!base || !url.startsWith(`${base}/`)) return undefined

  const encodedKey = url.slice(base.length + 1).split(/[?#]/)[0]
  const key = encodedKey.split('/').map((segment) => {
    try {
      return decodeURIComponent(segment)
    } catch {
      return segment
    }
  }).join('/')

  return key ? buildApiUrl(`/assets/blob?key=${encodeURIComponent(key)}`) : undefined
}

function articleFolderPublicBase(publicUrl: string, relativeId: string) {
  const base = publicUrl.replace(/\/+$/g, '')
  const normalizedId = relativeId.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const folderPath = normalizedId.split('/').slice(0, -1).join('/')
  return `${base}/${folderPath ? `${folderPath}/` : ''}`
}

export function resolveMarkdownResourceUrl({
  src,
  relativeId,
  publicConfig,
  assets = [],
  sourceAssets = [],
  assetObjectUrls = {},
  debugPublicUrl = false,
}: ResolveMarkdownResourceOptions): ResolvedMarkdownResourceUrl {
  const trimmed = src.trim()
  const cached = assets.find((asset) => asset.markdownPath === trimmed)
  if (cached) {
    const objectUrl = assetObjectUrls[cached.key]
    const fallbackUrl = objectUrl ?? buildApiUrl(`/assets/blob?key=${encodeURIComponent(cached.key)}`)
    if (cached.publicUrl) {
      return {
        url: cached.publicUrl,
        publicAsset: debugPublicUrl,
        fallbackUrl,
        resolved: true,
        trustedFallbackUrl: Boolean(objectUrl),
      }
    }
    return objectUrl
      ? { url: objectUrl, resolved: true, trustedLocalUrl: true }
      : { url: fallbackUrl, resolved: true }
  }
  const sourceAsset = sourceAssets.find((asset) => asset.markdownPath === trimmed)
  if (sourceAsset) {
    return {
      url: sourceAsset.publicUrl ?? buildApiUrl(`/posts/asset/blob?repoPath=${encodeURIComponent(sourceAsset.repoPath)}`),
      resolved: true,
    }
  }
  if (isSpecialUrl(trimmed)) {
    const fallbackUrl = buildConfiguredAssetFallbackUrl(publicConfig, trimmed)
    return isConfiguredAssetPublicUrl(publicConfig, trimmed)
      ? { url: trimmed, publicAsset: debugPublicUrl, fallbackUrl, resolved: true }
      : trimmed
  }
  if (!publicConfig?.BLOG_PUBLIC_URL || !relativeId) return trimmed

  if (trimmed.startsWith('/')) {
    return {
      url: `${publicConfig.BLOG_PUBLIC_URL.replace(/\/+$/g, '')}${trimmed}`,
      resolved: true,
    }
  }

  return {
    url: new URL(trimmed, articleFolderPublicBase(publicConfig.BLOG_PUBLIC_URL, relativeId)).toString(),
    resolved: true,
  }
}
