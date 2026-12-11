import type { WorkerEnv } from '../env'
import { requireConfig } from './config'
import { InvalidRequestError } from './input'

const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif'])

export class ImageExtensionChangeError extends Error {
  constructor() {
    super('Image extension cannot be changed')
    this.name = 'ImageExtensionChangeError'
  }
}

export function assertSameImageExtension(currentFilename: string, nextFilename: string) {
  const extensionOf = (filename: string) => {
    const dotIndex = filename.lastIndexOf('.')
    return dotIndex >= 0 ? filename.slice(dotIndex).toLowerCase() : ''
  }
  if (extensionOf(currentFilename) !== extensionOf(nextFilename)) throw new ImageExtensionChangeError()
}

export function normalizeRelativeId(relativeId: string) {
  return relativeId.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/')
}

export function assertSafeRelativeId(relativeId: string) {
  if (typeof relativeId !== 'string') throw new InvalidRequestError()
  const normalized = normalizeRelativeId(relativeId)
  if (!normalized) throw new InvalidRequestError()
  if (relativeId.startsWith('/') || normalized.includes('..')) throw new InvalidRequestError()
  if (normalized.split('/').some((part) => !part || part === '.' || part === '..' || part === '.git')) {
    throw new InvalidRequestError()
  }
  return normalized
}

export function assertSafeImageFilename(filename: string) {
  if (typeof filename !== 'string') throw new InvalidRequestError()
  const normalized = filename.trim()
  if (!normalized || normalized.includes('/') || normalized.includes('\\') || normalized.includes('..')) {
    throw new InvalidRequestError()
  }
  const dotIndex = normalized.lastIndexOf('.')
  const ext = dotIndex >= 0 ? normalized.slice(dotIndex).toLowerCase() : ''
  if (!imageExtensions.has(ext)) throw new InvalidRequestError()
  return normalized.replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, '-')
}

export function assertSafeRepoPath(env: WorkerEnv, repoPath: string) {
  if (typeof repoPath !== 'string') throw new InvalidRequestError()
  const postsDir = requireConfig(env).POSTS_DIR.replace(/^\/+|\/+$/g, '')
  const assetDir = (env.POST_ASSET_DIR ?? '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/')
  const normalized = repoPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/')
  const allowed = assetDir && normalized.startsWith(`${assetDir}/`) ? assetDir : postsDir
  if (!normalized.startsWith(`${allowed}/`)) throw new InvalidRequestError()
  if (normalized.includes('..') || normalized.split('/').includes('.git')) throw new InvalidRequestError()
  return normalized
}
