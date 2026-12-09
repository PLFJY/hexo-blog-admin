import { getUserFacingErrorMessage } from '../lib/errorMessage'
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Menu,
  MenuButton,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  SearchBox,
  Text,
  Tooltip,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components'
import { ArrowClockwiseRegular, ClipboardPasteRegular, CopyRegular, DeleteRegular, DismissRegular, ImageAddRegular, MoreHorizontalRegular, OpenRegular, RenameRegular, ResizeImageRegular } from '@fluentui/react-icons'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAdminBackground } from '../app/AdminBackgroundContext'
import { ApiError, buildApiUrl, getJson, sendJson } from '../lib/apiClient'
import { readImagesFromClipboard } from '../lib/clipboardImages'
import { formatBytes } from '../lib/formatBytes'
import { IMAGE_COMPRESSION_THRESHOLD_BYTES, compressImageToWebp, isCompressibleImage } from '../lib/imageCompression'
import type { DraftAsset, DraftAssetListResponse, DraftAssetUploadResponse, ImageWarehouseSourceAsset, RenameDraftAssetResponse } from '../shared/assetTypes'
import type { PostAsset } from '../shared/postTypes'
import { ImageCompressionDialog } from './ImageCompressionDialog'
import { ImagePreviewDialog } from './ImagePreviewDialog'
import { PendingIcon } from './PendingIcon'

function splitAssetFilename(filename: string) {
  const extensionStart = filename.lastIndexOf('.')
  if (extensionStart < 0) return { basename: filename, extension: '' }
  return { basename: filename.slice(0, extensionStart), extension: filename.slice(extensionStart) }
}

const useStyles = makeStyles({
  hiddenInput: { display: 'none' },
  panel: {
    display: 'grid',
    alignContent: 'start',
    gap: tokens.spacingVerticalS,
    minWidth: 0,
  },
  panelActions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: tokens.spacingHorizontalXS,
    minWidth: 0,
  },
  assetList: {
    display: 'grid',
    gap: 0,
    margin: 0,
    padding: 0,
    listStyleType: 'none',
  },
  assetItem: {
    display: 'grid',
    gridTemplateColumns: '68px minmax(0, 1fr) auto',
    gap: tokens.spacingHorizontalS,
    alignItems: 'center',
    minWidth: 0,
    padding: `${tokens.spacingVerticalS} 0`,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.colorNeutralStroke2,
  },
  preview: {
    width: '68px',
    height: '52px',
    objectFit: 'cover',
    borderRadius: tokens.borderRadiusSmall,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  previewFrame: {
    position: 'relative',
    display: 'block',
    width: '68px',
    height: '52px',
    padding: 0,
    border: 0,
    backgroundColor: 'transparent',
    cursor: 'zoom-in',
  },
  publicUrlPreview: {
    outline: `2px solid ${tokens.colorBrandBackground}`,
    outlineOffset: '2px',
  },
  publicUrlBadge: {
    position: 'absolute',
    top: '3px',
    right: '3px',
    padding: '1px 5px',
    borderRadius: tokens.borderRadiusSmall,
    color: tokens.colorNeutralForegroundOnBrand,
    backgroundColor: tokens.colorBrandBackground,
    fontSize: '10px',
    lineHeight: '13px',
    fontWeight: tokens.fontWeightSemibold,
    pointerEvents: 'none',
    boxShadow: tokens.shadow4,
  },
  meta: {
    display: 'grid',
    gap: tokens.spacingVerticalXXS,
    minWidth: 0,
    overflow: 'hidden',
  },
  filename: {
    display: 'block',
    minWidth: 0,
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    textOverflow: 'ellipsis',
  },
  metaDetail: {
    minWidth: 0,
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    textOverflow: 'ellipsis',
    color: tokens.colorNeutralForeground3,
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    flexShrink: 0,
    gap: tokens.spacingHorizontalXS,
  },
  uploadButton: { minHeight: '32px' },
  itemAction: {
    minWidth: '32px',
    width: '32px',
    height: '32px',
  },
  header: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: tokens.spacingHorizontalXS,
    minWidth: 0,
  },
  message: {
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}`,
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  successMessage: {
    borderTopColor: tokens.colorPaletteGreenBorder2,
    borderRightColor: tokens.colorPaletteGreenBorder2,
    borderBottomColor: tokens.colorPaletteGreenBorder2,
    borderLeftColor: tokens.colorPaletteGreenBorder2,
    backgroundColor: tokens.colorPaletteGreenBackground1,
  },
  errorMessage: {
    borderTopColor: tokens.colorPaletteRedBorder2,
    borderRightColor: tokens.colorPaletteRedBorder2,
    borderBottomColor: tokens.colorPaletteRedBorder2,
    borderLeftColor: tokens.colorPaletteRedBorder2,
    backgroundColor: tokens.colorPaletteRedBackground1,
  },
  dangerPrimaryButton: {
    color: tokens.colorNeutralForegroundOnBrand,
    backgroundColor: tokens.colorPaletteRedBackground3,
    ':hover': {
      color: tokens.colorNeutralForegroundOnBrand,
      backgroundColor: tokens.colorPaletteRedForeground1,
    },
    ':disabled': {
      backgroundColor: tokens.colorNeutralBackgroundDisabled,
      color: tokens.colorNeutralForegroundDisabled,
      borderTopColor: tokens.colorNeutralStrokeDisabled,
      borderRightColor: tokens.colorNeutralStrokeDisabled,
      borderBottomColor: tokens.colorNeutralStrokeDisabled,
      borderLeftColor: tokens.colorNeutralStrokeDisabled,
    },
  },
  popoverSurface: {
    display: 'grid',
    gap: tokens.spacingVerticalM,
    width: '300px',
  },
  confirmActions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: tokens.spacingHorizontalS,
  },
})

type MarkdownAssetPanelProps = {
  documentKey?: string
  relativeId: string
  draftId?: string
  expectedGenerationId?: string
  assetTargetType?: 'draft' | 'source-post'
  assets: DraftAsset[]
  sourceAssets?: PostAsset[]
  onAssetsChange: (assets: DraftAsset[]) => void
  onDraftIdChange?: (draftId: string, generationId?: string) => void
  onInsertMarkdown: (markdown: string, anchorId?: string) => string | undefined
  onMarkdownPathReplace?: (oldPath: string, newPath: string, oldFilename?: string, newFilename?: string) => void
  onSourceAssetRename?: (asset: PostAsset, filename: string) => void
  onSourceAssetDelete?: (asset: PostAsset) => void
  uploadDisabled?: boolean
  operationsDisabled?: boolean
  onOperationBusyChange?: (busy: boolean) => void
}

export type IncomingImageSource = 'file-picker' | 'clipboard-button' | 'paste'

export type MarkdownAssetPanelHandle = {
  handleIncomingImageFiles: (files: File[], source: IncomingImageSource, expectedToken?: object, anchorId?: string) => Promise<string[]>
  isOperationBusy: () => boolean
}

type CompressionDecision = 'compress' | 'original' | 'cancel'

export const MarkdownAssetPanel = forwardRef<MarkdownAssetPanelHandle, MarkdownAssetPanelProps>(function MarkdownAssetPanel({
  documentKey,
  relativeId,
  draftId,
  expectedGenerationId,
  assetTargetType = 'draft',
  assets,
  sourceAssets = [],
  onAssetsChange,
  onDraftIdChange,
  onInsertMarkdown,
  onMarkdownPathReplace,
  onSourceAssetRename,
  onSourceAssetDelete,
  uploadDisabled,
  operationsDisabled,
  onOperationBusyChange,
}, ref) {
  const styles = useStyles()
  const inputRef = useRef<HTMLInputElement>(null)
  const compressionDecisionRef = useRef<((decision: CompressionDecision) => void) | null>(null)
  const mountedRef = useRef(false)
  const activeOperationsRef = useRef(0)
  const { t } = useTranslation()
  const { assetPublicUrlDebug } = useAdminBackground()
  const [message, setMessage] = useState<{ operationToken: object; kind: 'success' | 'error' | 'info'; text: string } | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [refreshingToken, setRefreshingToken] = useState<object | null>(null)
  const [sourceRenameAsset, setSourceRenameAsset] = useState<ImageWarehouseSourceAsset | null>(null)
  const [tempRenameAsset, setTempRenameAsset] = useState<(DraftAsset & { kind: 'temp' }) | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ImageWarehouseSourceAsset | (DraftAsset & { kind: 'temp' }) | null>(null)
  const [compressionDialog, setCompressionDialog] = useState<{ operationToken: object; file: File; busy?: boolean; busyLabel?: string } | null>(null)
  const [imagePreview, setImagePreview] = useState<{ src: string; fallbackSrc?: string; alt: string } | null>(null)
  const [publicPreviewFallbackKeys, setPublicPreviewFallbackKeys] = useState<Set<string>>(() => new Set())
  const operationIdentity = documentKey || relativeId
  const [searchState, setSearchState] = useState({ operationIdentity, query: '' })
  const searchQuery = searchState.operationIdentity === operationIdentity ? searchState.query : ''
  const updateSearchQuery = (query: string) => setSearchState({ operationIdentity, query })
  const operationToken = useMemo(() => ({ identity: operationIdentity }), [operationIdentity])
  const contextRef = useRef({
    operationToken,
    relativeId,
    draftId,
    expectedGenerationId,
    assetTargetType,
    assets,
    onAssetsChange,
    onDraftIdChange,
    onInsertMarkdown,
    onMarkdownPathReplace,
    onOperationBusyChange,
  })
  useLayoutEffect(() => {
    contextRef.current = {
      operationToken,
      relativeId,
      draftId,
      expectedGenerationId,
      assetTargetType,
      assets,
      onAssetsChange,
      onDraftIdChange,
      onInsertMarkdown,
      onMarkdownPathReplace,
      onOperationBusyChange,
    }
  }, [assets, assetTargetType, draftId, expectedGenerationId, onAssetsChange, onDraftIdChange, onInsertMarkdown, onMarkdownPathReplace, onOperationBusyChange, operationToken, relativeId])

  const beginOperation = useCallback(() => {
    const notify = contextRef.current.onOperationBusyChange
    activeOperationsRef.current += 1
    if (activeOperationsRef.current === 1) notify?.(true)
    let finished = false
    return () => {
      if (finished) return
      finished = true
      activeOperationsRef.current = Math.max(0, activeOperationsRef.current - 1)
      if (activeOperationsRef.current === 0) notify?.(false)
    }
  }, [])
  const isOperationBusy = useCallback(() => activeOperationsRef.current > 0, [])

  const isCurrentOperation = useCallback((expectedToken: object) => mountedRef.current && contextRef.current.operationToken === expectedToken, [])
  const setMessageForOperation = useCallback((expectedToken: object, nextMessage: { kind: 'success' | 'error' | 'info'; text: string }) => {
    if (isCurrentOperation(expectedToken)) setMessage({ ...nextMessage, operationToken: expectedToken })
  }, [isCurrentOperation])

  useEffect(() => {
    compressionDecisionRef.current?.('cancel')
    compressionDecisionRef.current = null
  }, [operationToken])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      compressionDecisionRef.current?.('cancel')
      compressionDecisionRef.current = null
    }
  }, [])

  const warehouseAssets: Array<ImageWarehouseSourceAsset | (DraftAsset & { kind: 'temp' })> = [
    ...sourceAssets.map((asset) => ({ ...asset, kind: 'source' as const })),
    ...assets.map((asset) => ({ ...asset, kind: 'temp' as const })),
  ]
  const visibleMessage = message?.operationToken === operationToken ? message : null
  const visibleCompressionDialog = compressionDialog?.operationToken === operationToken ? compressionDialog : null
  const refreshing = refreshingToken === operationToken

  const refresh = useCallback(async (targetDraftId = draftId, expectedToken: object = operationToken, targetRelativeId = relativeId) => {
    if (!targetDraftId) return
    const response = await getJson<DraftAssetListResponse>(`/assets?draftId=${encodeURIComponent(targetDraftId)}&relativeId=${encodeURIComponent(targetRelativeId)}`)
    if (!isCurrentOperation(expectedToken)) return
    contextRef.current.onAssetsChange(response.manifest.assets)
  }, [draftId, isCurrentOperation, operationToken, relativeId])

  const readFileAsArrayBuffer = (file: File) =>
    new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'))
      reader.onload = () => (reader.result instanceof ArrayBuffer ? resolve(reader.result) : reject(new Error('Failed to read file')))
      reader.readAsArrayBuffer(file)
    })

  const arrayBufferToBase64 = (buffer: ArrayBuffer) => {
    const bytes = new Uint8Array(buffer)
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary)
  }

  const upload = useCallback(async (file: File, options?: { insertMarkdown?: boolean; anchorId?: string; onInsertRequestCreated?: (id: string | undefined) => void }, expectedToken: object = contextRef.current.operationToken) => {
    const uploadContext = contextRef.current
    if (uploadContext.operationToken !== expectedToken) return null
    setMessageForOperation(expectedToken, { kind: 'info', text: t('assets.uploading') })
    const buffer = await readFileAsArrayBuffer(file)
    if (!isCurrentOperation(expectedToken)) return null
    const response = await getJson<DraftAssetUploadResponse>('/assets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        draftId: uploadContext.draftId,
        expectedGenerationId: uploadContext.expectedGenerationId,
        targetType: uploadContext.assetTargetType,
        relativeId: uploadContext.relativeId,
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        contentBase64: arrayBufferToBase64(buffer),
      }),
    })
    if (!isCurrentOperation(expectedToken)) return response.asset
    contextRef.current = {
      ...contextRef.current,
      draftId: response.asset.draftId,
      expectedGenerationId: response.manifest.generationId,
    }
    contextRef.current.onDraftIdChange?.(response.asset.draftId, response.manifest.generationId)
    contextRef.current.onAssetsChange(response.manifest.assets)
    void refresh(response.asset.draftId, expectedToken, uploadContext.relativeId).catch(() => {
      setMessageForOperation(expectedToken, { kind: 'info', text: t('assets.refreshFailed') })
    })
    if (options?.insertMarkdown !== false && isCurrentOperation(expectedToken)) {
      const requestId = contextRef.current.onInsertMarkdown(`![${response.asset.filename}](${response.asset.markdownPath})`, options?.anchorId)
      options?.onInsertRequestCreated?.(requestId)
    }
    return response.asset
  }, [isCurrentOperation, refresh, setMessageForOperation, t])

  const askCompressionDecision = useCallback((file: File, expectedToken: object) =>
    new Promise<CompressionDecision>((resolve) => {
      compressionDecisionRef.current = resolve
      setCompressionDialog({ operationToken: expectedToken, file })
    }), [])

  const resolveCompressionDecision = (decision: CompressionDecision) => {
    compressionDecisionRef.current?.(decision)
    compressionDecisionRef.current = null
    if (decision !== 'compress') setCompressionDialog(null)
  }

  const handleIncomingImageFiles = useCallback(async (files: File[], source: IncomingImageSource, expectedToken: object = contextRef.current.operationToken, anchorId?: string): Promise<string[]> => {
    const finishOperation = beginOperation()
    const requestIds: string[] = []
    try {
      void source
      for (const file of files) {
        if (!isCurrentOperation(expectedToken)) return requestIds
        if (!file.type.startsWith('image/')) {
          setMessageForOperation(expectedToken, { kind: 'error', text: t('assets.notImage') })
          continue
        }

        let uploadFile = file
        let compressed = false
        let uploadNote = ''
        const originalSize = file.size

        if (file.size > IMAGE_COMPRESSION_THRESHOLD_BYTES) {
          if (!isCompressibleImage(file)) {
            uploadNote = t('assets.compressionNotSupported')
            setMessageForOperation(expectedToken, { kind: 'info', text: uploadNote })
          } else {
            const decision = await askCompressionDecision(file, expectedToken)
            if (!isCurrentOperation(expectedToken)) return requestIds
            if (decision === 'cancel') continue
            if (decision === 'compress') {
              try {
                setCompressionDialog({ operationToken: expectedToken, file, busy: true, busyLabel: t('assets.compressing') })
                setMessageForOperation(expectedToken, { kind: 'info', text: t('assets.compressing') })
                const result = await compressImageToWebp(file)
                if (!isCurrentOperation(expectedToken)) return requestIds
                if (result.compressedSize >= result.originalSize) {
                  uploadNote = t('assets.compressionNotUseful')
                  setMessageForOperation(expectedToken, { kind: 'info', text: uploadNote })
                } else {
                  uploadFile = result.file
                  compressed = true
                }
              } catch (error) {
                setMessageForOperation(expectedToken, { kind: 'error', text: `${t('assets.compressionFailed')}: ${getUserFacingErrorMessage(error)}` })
                if (isCurrentOperation(expectedToken)) setCompressionDialog(null)
                continue
              } finally {
                if (isCurrentOperation(expectedToken)) setCompressionDialog(null)
              }
            }
          }
        }

        try {
          setMessageForOperation(expectedToken, { kind: 'info', text: t('assets.uploading') })
          let insertionRequestMissing = false
          const asset = await upload(uploadFile, {
            anchorId,
            onInsertRequestCreated: (id) => {
              if (id) requestIds.push(id)
              else insertionRequestMissing = true
            },
          }, expectedToken)
          if (!asset || !isCurrentOperation(expectedToken)) return requestIds
          setMessageForOperation(expectedToken, insertionRequestMissing ? {
            kind: 'error',
            text: t('assets.uploadedButInsertNotQueued', { filename: asset.filename }),
          } : {
            kind: 'success',
            text: `${uploadNote ? `${uploadNote} ` : ''}${t('assets.uploadSuccessDetail', {
              filename: asset.filename,
              originalSize: formatBytes(originalSize),
              finalSize: formatBytes(uploadFile.size),
              compressed: compressed ? t('assets.compressed') : t('assets.notCompressed'),
            })}`,
          })
        } catch (error) {
          const payload = error instanceof ApiError && typeof error.payload === 'object' && error.payload !== null
            ? error.payload as { code?: unknown }
            : undefined
          const message = error instanceof ApiError && payload?.code === 'DRAFT_EXISTS'
            ? t('assets.existingDraftUploadBlocked')
            : getUserFacingErrorMessage(error)
          setMessageForOperation(expectedToken, { kind: 'error', text: message })
        }
      }
    } finally {
      finishOperation()
    }
    return requestIds
  }, [askCompressionDecision, beginOperation, isCurrentOperation, setMessageForOperation, t, upload])

  useImperativeHandle(ref, () => ({ handleIncomingImageFiles, isOperationBusy }), [handleIncomingImageFiles, isOperationBusy])

  const uploadFromClipboard = async () => {
    const finishOperation = beginOperation()
    const expectedToken = contextRef.current.operationToken
    try {
      const files = await readImagesFromClipboard()
      if (!isCurrentOperation(expectedToken)) return
      if (files.length === 0) {
        setMessageForOperation(expectedToken, { kind: 'error', text: t('assets.clipboardNoImage') })
        return
      }
      await handleIncomingImageFiles(files, 'clipboard-button', expectedToken)
    } catch (error) {
      const text = error instanceof Error && error.message === 'CLIPBOARD_READ_UNSUPPORTED'
        ? t('assets.clipboardUnsupported')
        : t('assets.clipboardReadFailed')
      setMessageForOperation(expectedToken, { kind: 'error', text })
    } finally {
      finishOperation()
    }
  }

  const removeTemp = (asset: DraftAsset) => {
    const finishOperation = beginOperation()
    const expectedKey = contextRef.current.operationToken
    setBusyKey(asset.key)
    void sendJson<{ deleted: boolean }>(`/assets?key=${encodeURIComponent(asset.key)}`, 'DELETE')
      .then(() => {
        if (!isCurrentOperation(expectedKey)) return
        contextRef.current.onAssetsChange(contextRef.current.assets.filter((item) => item.key !== asset.key))
        setMessageForOperation(expectedKey, { kind: 'success', text: t('assets.deleted') })
      })
      .catch((error: unknown) => setMessageForOperation(expectedKey, { kind: 'error', text: getUserFacingErrorMessage(error) }))
      .finally(() => {
        if (isCurrentOperation(expectedKey)) setBusyKey(null)
        finishOperation()
      })
  }

  const compressTemp = async (asset: DraftAsset) => {
    const finishOperation = beginOperation()
    const expectedKey = contextRef.current.operationToken
    setBusyKey(asset.key)
    try {
      if (!asset.contentType.startsWith('image/')) {
        setMessageForOperation(expectedKey, { kind: 'error', text: t('assets.notImage') })
        return
      }
      const response = await fetch(buildApiUrl(`/assets/blob?key=${encodeURIComponent(asset.key)}`), { credentials: 'include' })
      if (!isCurrentOperation(expectedKey)) return
      if (!response.ok) throw new Error(`Failed to read cached image: ${response.status}`)
      const blob = await response.blob()
      if (!isCurrentOperation(expectedKey)) return
      const file = new File([blob], asset.filename, { type: asset.contentType || blob.type || 'application/octet-stream' })
      if (!isCompressibleImage(file)) {
        setMessageForOperation(expectedKey, { kind: 'info', text: t('assets.compressionNotSupported') })
        return
      }

      setMessageForOperation(expectedKey, { kind: 'info', text: t('assets.compressing') })
      const result = await compressImageToWebp(file)
      if (!isCurrentOperation(expectedKey)) return
      if (result.compressedSize >= result.originalSize) {
        setMessageForOperation(expectedKey, { kind: 'info', text: t('assets.compressionNotUseful') })
        return
      }

      setMessageForOperation(expectedKey, { kind: 'info', text: t('assets.uploading') })
      const nextAsset = await upload(result.file, { insertMarkdown: false }, expectedKey)
      if (!nextAsset || !isCurrentOperation(expectedKey)) return
      if (nextAsset.markdownPath !== asset.markdownPath || nextAsset.filename !== asset.filename) {
        contextRef.current.onMarkdownPathReplace?.(asset.markdownPath, nextAsset.markdownPath, asset.filename, nextAsset.filename)
      }
      if (nextAsset.key !== asset.key) {
        await sendJson<{ deleted: boolean }>(`/assets?key=${encodeURIComponent(asset.key)}`, 'DELETE')
        await refresh(nextAsset.draftId, expectedKey)
      }
      setMessageForOperation(expectedKey, {
        kind: 'success',
        text: t('assets.compressCacheSuccess', {
          filename: nextAsset.filename,
          originalSize: formatBytes(result.originalSize),
          finalSize: formatBytes(result.compressedSize),
        }),
      })
    } catch (error) {
      setMessageForOperation(expectedKey, { kind: 'error', text: `${t('assets.compressionFailed')}: ${getUserFacingErrorMessage(error)}` })
    } finally {
      if (isCurrentOperation(expectedKey)) setBusyKey(null)
      finishOperation()
    }
  }

  const renameTemp = (asset: DraftAsset, filename: string) => {
    if (assets.some((item) => item.key !== asset.key && item.filename === filename.trim())) {
      setMessageForOperation(operationToken, { kind: 'error', text: t('assets.filenameDuplicate') })
      return
    }
    const finishOperation = beginOperation()
    const expectedKey = contextRef.current.operationToken
    setBusyKey(asset.key)
    void sendJson<RenameDraftAssetResponse>('/assets/rename', 'POST', { key: asset.key, filename })
      .then((response) => {
        if (!isCurrentOperation(expectedKey)) return
        contextRef.current.onAssetsChange(response.manifest.assets)
        contextRef.current.onMarkdownPathReplace?.(asset.markdownPath, response.asset.markdownPath, asset.filename, response.asset.filename)
        setMessageForOperation(expectedKey, { kind: 'success', text: t('assets.renameSuccess') })
      })
      .catch((error: unknown) => setMessageForOperation(expectedKey, { kind: 'error', text: getUserFacingErrorMessage(error) }))
      .finally(() => {
        if (isCurrentOperation(expectedKey)) setBusyKey(null)
        finishOperation()
      })
  }

  const assetKey = (asset: ImageWarehouseSourceAsset | (DraftAsset & { kind: 'temp' })) => asset.kind === 'source' ? asset.repoPath : asset.key

  const fallbackPreviewUrl = (asset: ImageWarehouseSourceAsset | (DraftAsset & { kind: 'temp' })) => {
    if (asset.kind === 'source') {
      return buildApiUrl(`/posts/asset/blob?repoPath=${encodeURIComponent(asset.repoPath)}`)
    }
    return buildApiUrl(`/assets/blob?key=${encodeURIComponent(asset.key)}`)
  }

  const previewUrl = (asset: ImageWarehouseSourceAsset | (DraftAsset & { kind: 'temp' })) => {
    if (publicPreviewFallbackKeys.has(assetKey(asset))) return fallbackPreviewUrl(asset)
    return asset.publicUrl ?? fallbackPreviewUrl(asset)
  }

  const copyPath = async (path: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error(t('assets.copyFailed'))
      await navigator.clipboard.writeText(path)
      setMessageForOperation(operationToken, { kind: 'success', text: t('assets.pathCopied') })
    } catch {
      setMessageForOperation(operationToken, { kind: 'error', text: t('assets.copyFailed') })
    }
  }

  const openPreview = (asset: ImageWarehouseSourceAsset | (DraftAsset & { kind: 'temp' })) => {
    setImagePreview({
      src: previewUrl(asset),
      fallbackSrc: asset.publicUrl ? fallbackPreviewUrl(asset) : undefined,
      alt: asset.filename,
    })
  }

  return (
    <section className={styles.panel} data-testid="markdown-asset-panel">
      <div className={styles.header}>
        <Tooltip content={t('assets.upload')} relationship="label">
          <Button className={styles.uploadButton} appearance="secondary" size="small" icon={<ImageAddRegular />} aria-label={t('assets.upload')} onClick={() => inputRef.current?.click()} disabled={!relativeId || uploadDisabled || operationsDisabled}>{t('assets.upload')}</Button>
        </Tooltip>
        <Tooltip content={t('assets.uploadFromClipboard')} relationship="label">
          <Button className={styles.itemAction} appearance="subtle" size="small" icon={<ClipboardPasteRegular />} aria-label={t('assets.uploadFromClipboard')} onClick={() => void uploadFromClipboard()} disabled={!relativeId || uploadDisabled || operationsDisabled} />
        </Tooltip>
        <Tooltip content={t('actions.refresh')} relationship="label">
          <Button className={styles.itemAction} appearance="subtle" size="small" aria-busy={refreshing} icon={<PendingIcon pending={refreshing} size={16}><ArrowClockwiseRegular /></PendingIcon>} aria-label={t('actions.refresh')} onClick={() => {
            const expectedToken = operationToken
            if (!draftId || refreshing || operationsDisabled) return
            setRefreshingToken(expectedToken)
            void refresh(draftId, expectedToken).catch((error: unknown) => {
              setMessageForOperation(expectedToken, { kind: 'error', text: getUserFacingErrorMessage(error) })
            }).finally(() => {
              if (contextRef.current.operationToken === expectedToken) setRefreshingToken(null)
            })
          }} disabled={!draftId || refreshing || operationsDisabled} />
        </Tooltip>
      </div>
      <input
        ref={inputRef}
        className={styles.hiddenInput}
        type="file"
        accept="image/*"
        multiple
        onChange={(event) => {
          const input = event.currentTarget
          const files = Array.from(input.files ?? [])
          if (files.length === 0) return
          void handleIncomingImageFiles(files, 'file-picker').finally(() => {
            if (inputRef.current) inputRef.current.value = ''
          })
        }}
      />
      {visibleMessage ? (
        <div className={mergeClasses(styles.message, visibleMessage.kind === 'success' ? styles.successMessage : visibleMessage.kind === 'error' ? styles.errorMessage : undefined)}>
          <Text role={visibleMessage.kind === 'error' ? 'alert' : 'status'}>{visibleMessage.text}</Text>
        </div>
      ) : null}
      <SearchBox
        size="small"
        value={searchQuery}
        onChange={(_, data) => updateSearchQuery(data.value)}
        placeholder={t('assets.search')}
        aria-label={t('assets.search')}
      />
      <ul className={styles.assetList}>
        {warehouseAssets.filter((asset) => {
          const query = searchQuery.trim().toLocaleLowerCase()
          return !query || `${asset.filename} ${asset.markdownPath} ${asset.kind}`.toLocaleLowerCase().includes(query)
        }).map((asset) => {
          const key = assetKey(asset)
          const usingPublicUrl = Boolean(asset.publicUrl && !publicPreviewFallbackKeys.has(key))
          return (
            <li className={styles.assetItem} key={key} data-testid="markdown-asset-item">
              <button className={styles.previewFrame} type="button" onClick={() => openPreview(asset)} aria-label={`${t('assets.preview')}: ${asset.filename}`}>
                <img
                  className={mergeClasses(styles.preview, assetPublicUrlDebug && usingPublicUrl && styles.publicUrlPreview)}
                  src={previewUrl(asset)}
                  alt={asset.filename}
                  loading="lazy"
                  onError={() => {
                    if (!asset.publicUrl) return
                    setPublicPreviewFallbackKeys((current) => {
                      if (current.has(key)) return current
                      return new Set(current).add(key)
                    })
                  }}
                />
                {assetPublicUrlDebug && usingPublicUrl ? <span className={styles.publicUrlBadge}>PUBLIC</span> : null}
              </button>
              <div className={styles.meta}>
                <Tooltip content={asset.filename} relationship="label">
                  <Text className={styles.filename} weight="semibold" truncate data-testid="markdown-asset-filename">{asset.filename}</Text>
                </Tooltip>
                <Text className={styles.metaDetail} size={200} truncate>
                  {formatBytes(asset.size)} · {asset.kind === 'source' ? t('assets.source') : t('assets.temp')}
                </Text>
              </div>
              <span className={styles.actions}>
                <Tooltip content={t('actions.insert')} relationship="label">
                  <Button className={styles.itemAction} appearance="subtle" size="small" icon={<ImageAddRegular />} aria-label={`${t('actions.insert')}: ${asset.filename}`} disabled={operationsDisabled} onClick={() => onInsertMarkdown(`![${asset.filename}](${asset.markdownPath})`)} />
                </Tooltip>
                <Menu positioning="below-end">
                  <MenuTrigger disableButtonEnhancement>
                  <MenuButton className={styles.itemAction} appearance="subtle" size="small" icon={<MoreHorizontalRegular />} aria-label={`${t('assets.moreActions')}: ${asset.filename}`} />
                  </MenuTrigger>
                  <MenuPopover>
                    <MenuList>
                      <MenuItem icon={<CopyRegular />} onClick={() => copyPath(asset.markdownPath)}>{t('actions.copy')}</MenuItem>
                      <MenuItem icon={<OpenRegular />} onClick={() => openPreview(asset)}>{t('assets.preview')}</MenuItem>
                      {asset.kind === 'source' && onSourceAssetRename ? (
                        <MenuItem icon={<RenameRegular />} disabled={operationsDisabled} onClick={() => setSourceRenameAsset(asset)}>{t('actions.rename')}</MenuItem>
                      ) : asset.kind === 'temp' ? (
                        <>
                          <MenuItem icon={<RenameRegular />} disabled={operationsDisabled || busyKey === asset.key} onClick={() => setTempRenameAsset(asset)}>{t('actions.rename')}</MenuItem>
                          <MenuItem icon={<ResizeImageRegular />} disabled={operationsDisabled || busyKey === asset.key} onClick={() => void compressTemp(asset)}>{t('assets.compressCache')}</MenuItem>
                        </>
                      ) : null}
                      {asset.kind === 'temp' || onSourceAssetDelete ? (
                        <MenuItem icon={<DeleteRegular />} disabled={operationsDisabled || (asset.kind === 'temp' && busyKey === asset.key)} onClick={() => setDeleteTarget(asset)}>{t('actions.delete')}</MenuItem>
                      ) : null}
                    </MenuList>
                  </MenuPopover>
                </Menu>
              </span>
            </li>
          )
        })}
      </ul>
      {sourceRenameAsset ? (
        <SourceAssetRenameDialog
          asset={sourceRenameAsset}
          existingFilenames={sourceAssets.filter((asset) => asset.repoPath !== sourceRenameAsset.repoPath).map((asset) => asset.filename)}
          onClose={() => setSourceRenameAsset(null)}
          onConfirm={(filename) => {
            onSourceAssetRename?.(sourceRenameAsset, filename)
            setSourceRenameAsset(null)
          }}
        />
      ) : null}
      {tempRenameAsset ? (
        <TempAssetRenameDialog
          asset={tempRenameAsset}
          existingFilenames={assets.filter((item) => item.key !== tempRenameAsset.key).map((item) => item.filename)}
          busy={operationsDisabled || busyKey === tempRenameAsset.key}
          onClose={() => setTempRenameAsset(null)}
          onConfirm={(filename) => {
            renameTemp(tempRenameAsset, filename)
            setTempRenameAsset(null)
          }}
        />
      ) : null}
      {deleteTarget ? (
        <AssetDeleteDialog
          assetName={deleteTarget.filename}
          assetKind={deleteTarget.kind}
          open
          busy={operationsDisabled || (deleteTarget.kind === 'temp' && busyKey === deleteTarget.key)}
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => {
            if (deleteTarget.kind === 'temp') removeTemp(deleteTarget)
            else onSourceAssetDelete?.(deleteTarget)
            setDeleteTarget(null)
          }}
        />
      ) : null}
      <ImageCompressionDialog
        open={Boolean(visibleCompressionDialog)}
        file={visibleCompressionDialog?.file ?? null}
        busy={visibleCompressionDialog?.busy}
        busyLabel={visibleCompressionDialog?.busyLabel}
        onCompress={() => resolveCompressionDecision('compress')}
        onUploadOriginal={() => resolveCompressionDecision('original')}
        onCancel={() => resolveCompressionDecision('cancel')}
      />
      <ImagePreviewDialog
        open={Boolean(imagePreview)}
        src={imagePreview?.src}
        fallbackSrc={imagePreview?.fallbackSrc}
        alt={imagePreview?.alt}
        onClose={() => setImagePreview(null)}
      />
    </section>
  )
})

function SourceAssetRenameDialog({
  asset,
  existingFilenames,
  onClose,
  onConfirm,
}: {
  asset: ImageWarehouseSourceAsset
  existingFilenames: string[]
  onClose: () => void
  onConfirm: (filename: string) => void
}) {
  const { t } = useTranslation()
  const { basename, extension } = splitAssetFilename(asset.filename)
  const [filename, setFilename] = useState(basename)
  const nextFilename = `${filename.trim()}${extension}`
  const duplicate = existingFilenames.includes(nextFilename)
  return (
    <Dialog open onOpenChange={(_, data) => !data.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{t('assets.renameSourceAsset')}</DialogTitle>
          <DialogContent>
            <Text>{t('assets.renameSourceDescription')}</Text>
            <Field label={t('assets.filename')} validationMessage={duplicate ? t('assets.filenameDuplicate') : undefined} validationState={duplicate ? 'error' : 'none'}>
              <Input autoFocus value={filename} contentAfter={<span>{extension}</span>} onChange={(_, data) => setFilename(data.value)} />
            </Field>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>{t('actions.cancel')}</Button>
            <Button appearance="primary" disabled={!filename.trim() || nextFilename === asset.filename || duplicate} onClick={() => onConfirm(nextFilename)}>{t('assets.renameSourceAsset')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
function TempAssetRenameDialog({
  asset,
  existingFilenames,
  busy,
  onClose,
  onConfirm,
}: {
  asset: DraftAsset
  existingFilenames: string[]
  busy?: boolean
  onClose: () => void
  onConfirm: (filename: string) => void
}) {
  const styles = useStyles()
  const { t } = useTranslation()
  const { basename, extension } = splitAssetFilename(asset.filename)
  const [filename, setFilename] = useState(basename)
  const nextFilename = `${filename.trim()}${extension}`
  const duplicate = existingFilenames.includes(nextFilename)
  return (
    <Dialog open onOpenChange={(_, data) => !data.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{t('assets.renameTempAsset')}</DialogTitle>
          <DialogContent>
            <Input autoFocus value={filename} contentAfter={<span>{extension}</span>} onChange={(_, data) => setFilename(data.value)} />
            {duplicate ? <Text>{t('assets.filenameDuplicate')}</Text> : null}
            <div className={styles.confirmActions}>
              <Button onClick={onClose}>{t('actions.cancel')}</Button>
              <Button appearance="primary" disabled={busy || !filename.trim() || nextFilename === asset.filename || duplicate} onClick={() => onConfirm(nextFilename)}>
                {t('actions.confirm')}
              </Button>
            </div>
          </DialogContent>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}

function AssetDeleteDialog({
  assetName,
  assetKind,
  open,
  busy,
  onClose,
  onConfirm,
}: {
  assetName: string
  assetKind: 'temp' | 'source'
  open: boolean
  busy?: boolean
  onClose: () => void
  onConfirm: () => void
}) {
  const styles = useStyles()
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={(_, data) => !data.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle action={<Tooltip content={t('actions.close')} relationship="label"><Button appearance="subtle" icon={<DismissRegular />} aria-label={t('actions.close')} onClick={onClose} /></Tooltip>}>
            {t(assetKind === 'source' ? 'assets.confirmDeleteSourceTitle' : 'assets.confirmDeleteTempTitle')}
          </DialogTitle>
          <DialogContent>
            <Text>{t(assetKind === 'source' ? 'assets.confirmDeleteSourceDescription' : 'assets.confirmDeleteTempDescription')}</Text>
            <Text weight="semibold">{assetName}</Text>
            <div className={styles.confirmActions}>
              <Button appearance="secondary" onClick={onClose}>{t('actions.cancel')}</Button>
              <Button appearance="primary" className={styles.dangerPrimaryButton} icon={<DeleteRegular />} disabled={busy} onClick={onConfirm}>
                {t(assetKind === 'source' ? 'assets.deleteAndCommit' : 'actions.delete')}
              </Button>
            </div>
          </DialogContent>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
