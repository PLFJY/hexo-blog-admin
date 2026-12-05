import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Input,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  Text,
  Title3,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components'
import { CopyRegular, DeleteRegular, ImageAddRegular, OpenRegular, RenameRegular, ResizeImageRegular } from '@fluentui/react-icons'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAdminBackground } from '../app/AdminBackgroundContext'
import { buildApiUrl, getJson, sendJson } from '../lib/apiClient'
import { readImagesFromClipboard } from '../lib/clipboardImages'
import { formatBytes } from '../lib/formatBytes'
import { IMAGE_COMPRESSION_THRESHOLD_BYTES, compressImageToWebp, isCompressibleImage } from '../lib/imageCompression'
import type { DraftAsset, DraftAssetListResponse, DraftAssetUploadResponse, ImageWarehouseSourceAsset, RenameDraftAssetResponse } from '../shared/assetTypes'
import type { PostAsset } from '../shared/postTypes'
import { usePageStyles } from '../pages/pageStyles'
import { ImageCompressionDialog } from './ImageCompressionDialog'
import { ImagePreviewDialog } from './ImagePreviewDialog'

const useStyles = makeStyles({
  hiddenInput: { display: 'none' },
  assetList: {
    display: 'grid',
    gap: tokens.spacingVerticalS,
    margin: 0,
    padding: 0,
    listStyleType: 'none',
  },
  assetItem: {
    display: 'grid',
    gridTemplateColumns: '72px minmax(0, 1fr) auto',
    gap: tokens.spacingHorizontalM,
    alignItems: 'center',
    padding: tokens.spacingVerticalS,
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: tokens.colorNeutralStroke2,
    borderRightWidth: '1px',
    borderRightStyle: 'solid',
    borderRightColor: tokens.colorNeutralStroke2,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.colorNeutralStroke2,
    borderLeftWidth: '1px',
    borderLeftStyle: 'solid',
    borderLeftColor: tokens.colorNeutralStroke2,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    transition: 'all 0.15s cubic-bezier(0.4, 0, 0.2, 1)',
    '@media (max-width: 600px)': {
      gridTemplateColumns: '72px 1fr',
      alignItems: 'start',
    },
    ':hover': {
      borderTopColor: tokens.colorNeutralStroke1Hover,
      borderRightColor: tokens.colorNeutralStroke1Hover,
      borderBottomColor: tokens.colorNeutralStroke1Hover,
      borderLeftColor: tokens.colorNeutralStroke1Hover,
      backgroundColor: tokens.colorNeutralBackground1Hover,
    },
  },
  preview: {
    width: '72px',
    height: '48px',
    objectFit: 'cover',
    borderRadius: tokens.borderRadiusSmall,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  previewFrame: {
    position: 'relative',
    display: 'block',
    width: '72px',
    height: '48px',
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
    gap: '2px',
    minWidth: 0,
    '& > *': {
      overflowWrap: 'anywhere',
      whiteSpace: 'normal',
    },
  },
  actions: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: tokens.spacingHorizontalXS,
    '@media (max-width: 600px)': {
      gridColumn: '1 / span 2',
      justifyContent: 'flex-start',
      marginTop: tokens.spacingVerticalS,
    },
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
  assets: DraftAsset[]
  sourceAssets?: PostAsset[]
  onAssetsChange: (assets: DraftAsset[]) => void
  onDraftIdChange?: (draftId: string) => void
  onInsertMarkdown: (markdown: string, anchorId?: string) => void
  onMarkdownPathReplace?: (oldPath: string, newPath: string, oldFilename?: string, newFilename?: string) => void
  onSourceAssetRename?: (asset: PostAsset, filename: string) => void
  onSourceAssetDelete?: (asset: PostAsset) => void
  uploadDisabled?: boolean
  operationsDisabled?: boolean
  onOperationBusyChange?: (busy: boolean) => void
}

export type IncomingImageSource = 'file-picker' | 'clipboard-button' | 'paste'

export type MarkdownAssetPanelHandle = {
  handleIncomingImageFiles: (files: File[], source: IncomingImageSource, expectedToken?: object, anchorId?: string) => Promise<void>
  isOperationBusy: () => boolean
}

type CompressionDecision = 'compress' | 'original' | 'cancel'

export const MarkdownAssetPanel = forwardRef<MarkdownAssetPanelHandle, MarkdownAssetPanelProps>(function MarkdownAssetPanel({
  documentKey,
  relativeId,
  draftId,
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
  const pageStyles = usePageStyles()
  const inputRef = useRef<HTMLInputElement>(null)
  const compressionDecisionRef = useRef<((decision: CompressionDecision) => void) | null>(null)
  const mountedRef = useRef(false)
  const activeOperationsRef = useRef(0)
  const { t } = useTranslation()
  const { assetPublicUrlDebug } = useAdminBackground()
  const [message, setMessage] = useState<{ operationToken: object; kind: 'success' | 'error' | 'info'; text: string } | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [sourceRenameAsset, setSourceRenameAsset] = useState<ImageWarehouseSourceAsset | null>(null)
  const [compressionDialog, setCompressionDialog] = useState<{ operationToken: object; file: File; busy?: boolean; busyLabel?: string } | null>(null)
  const [imagePreview, setImagePreview] = useState<{ src: string; fallbackSrc?: string; alt: string } | null>(null)
  const [publicPreviewFallbackKeys, setPublicPreviewFallbackKeys] = useState<Set<string>>(() => new Set())
  const operationIdentity = documentKey || relativeId
  const operationToken = useMemo(() => ({ identity: operationIdentity }), [operationIdentity])
  const contextRef = useRef({
    operationToken,
    relativeId,
    draftId,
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
      assets,
      onAssetsChange,
      onDraftIdChange,
      onInsertMarkdown,
      onMarkdownPathReplace,
      onOperationBusyChange,
    }
  }, [assets, draftId, onAssetsChange, onDraftIdChange, onInsertMarkdown, onMarkdownPathReplace, onOperationBusyChange, operationToken, relativeId])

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

  const upload = useCallback(async (file: File, options?: { insertMarkdown?: boolean; anchorId?: string }, expectedToken: object = contextRef.current.operationToken) => {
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
        relativeId: uploadContext.relativeId,
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        contentBase64: arrayBufferToBase64(buffer),
      }),
    })
    if (!isCurrentOperation(expectedToken)) return response.asset
    contextRef.current.onDraftIdChange?.(response.asset.draftId)
    contextRef.current.onAssetsChange(response.manifest.assets)
    await refresh(response.asset.draftId, expectedToken, uploadContext.relativeId)
    if (options?.insertMarkdown !== false && isCurrentOperation(expectedToken)) {
      contextRef.current.onInsertMarkdown(`![${response.asset.filename}](${response.asset.markdownPath})`, options?.anchorId)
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

  const handleIncomingImageFiles = useCallback(async (files: File[], source: IncomingImageSource, expectedToken: object = contextRef.current.operationToken, anchorId?: string) => {
    const finishOperation = beginOperation()
    try {
      void source
      for (const file of files) {
        if (!isCurrentOperation(expectedToken)) return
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
            if (!isCurrentOperation(expectedToken)) return
            if (decision === 'cancel') continue
            if (decision === 'compress') {
              try {
                setCompressionDialog({ operationToken: expectedToken, file, busy: true, busyLabel: t('assets.compressing') })
                setMessageForOperation(expectedToken, { kind: 'info', text: t('assets.compressing') })
                const result = await compressImageToWebp(file)
                if (!isCurrentOperation(expectedToken)) return
                if (result.compressedSize >= result.originalSize) {
                  uploadNote = t('assets.compressionNotUseful')
                  setMessageForOperation(expectedToken, { kind: 'info', text: uploadNote })
                } else {
                  uploadFile = result.file
                  compressed = true
                }
              } catch (error) {
                setMessageForOperation(expectedToken, { kind: 'error', text: `${t('assets.compressionFailed')}: ${error instanceof Error ? error.message : 'Unknown error'}` })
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
          const asset = await upload(uploadFile, { anchorId }, expectedToken)
          if (!asset || !isCurrentOperation(expectedToken)) return
          setMessageForOperation(expectedToken, {
            kind: 'success',
            text: `${uploadNote ? `${uploadNote} ` : ''}${t('assets.uploadSuccessDetail', {
              filename: asset.filename,
              originalSize: formatBytes(originalSize),
              finalSize: formatBytes(uploadFile.size),
              compressed: compressed ? t('assets.compressed') : t('assets.notCompressed'),
            })}`,
          })
        } catch (error) {
          setMessageForOperation(expectedToken, { kind: 'error', text: error instanceof Error ? error.message : 'Unknown error' })
        }
      }
    } finally {
      finishOperation()
    }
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
      .catch((error: unknown) => setMessageForOperation(expectedKey, { kind: 'error', text: error instanceof Error ? error.message : 'Unknown error' }))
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
      setMessageForOperation(expectedKey, { kind: 'error', text: `${t('assets.compressionFailed')}: ${error instanceof Error ? error.message : 'Unknown error'}` })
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
      .catch((error: unknown) => setMessageForOperation(expectedKey, { kind: 'error', text: error instanceof Error ? error.message : 'Unknown error' }))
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

  const copyPath = (path: string) => {
    void navigator.clipboard?.writeText(path)
    setMessageForOperation(operationToken, { kind: 'success', text: t('assets.pathCopied') })
  }

  const openPreview = (asset: ImageWarehouseSourceAsset | (DraftAsset & { kind: 'temp' })) => {
    setImagePreview({
      src: previewUrl(asset),
      fallbackSrc: asset.publicUrl ? fallbackPreviewUrl(asset) : undefined,
      alt: asset.filename,
    })
  }

  return (
    <section className={pageStyles.card}>
      <div className={pageStyles.row}>
        <Title3>{t('assets.warehouse')}</Title3>
        <Button appearance="secondary" icon={<ImageAddRegular />} onClick={() => inputRef.current?.click()} disabled={!relativeId || uploadDisabled || operationsDisabled}>
          {t('assets.upload')}
        </Button>
        <Button appearance="secondary" onClick={() => void uploadFromClipboard()} disabled={!relativeId || uploadDisabled || operationsDisabled}>
          {t('assets.uploadFromClipboard')}
        </Button>
        <Button appearance="secondary" onClick={() => void refresh()} disabled={!draftId}>
          {t('actions.refresh')}
        </Button>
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
          <Text>{visibleMessage.text}</Text>
        </div>
      ) : null}
      <ul className={styles.assetList}>
        {warehouseAssets.map((asset) => {
          const key = assetKey(asset)
          const usingPublicUrl = Boolean(asset.publicUrl && !publicPreviewFallbackKeys.has(key))
          return (
            <li className={styles.assetItem} key={key}>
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
              <span className={styles.meta}>
                <span>
                  <Badge appearance="tint" color={asset.kind === 'source' ? 'brand' : 'success'}>{asset.kind === 'source' ? t('assets.source') : t('assets.temp')}</Badge>
                </span>
                <Text weight="semibold" truncate>{asset.filename}</Text>
                <Text size={200} truncate>{asset.markdownPath}</Text>
                <Text size={200}>{formatBytes(asset.size)}</Text>
              </span>
              <span className={styles.actions}>
                <Button appearance="subtle" icon={<CopyRegular />} onClick={() => copyPath(asset.markdownPath)}>{t('actions.copy')}</Button>
                <Button appearance="subtle" icon={<ImageAddRegular />} onClick={() => onInsertMarkdown(`![${asset.filename}](${asset.markdownPath})`)}>{t('actions.insert')}</Button>
                <Button appearance="subtle" icon={<OpenRegular />} onClick={() => openPreview(asset)}>{t('assets.preview')}</Button>
                {asset.kind === 'source' && onSourceAssetRename ? (
                  <Button appearance="subtle" icon={<RenameRegular />} onClick={() => setSourceRenameAsset(asset)} disabled={operationsDisabled}>{t('actions.rename')}</Button>
                ) : asset.kind === 'temp' ? (
                  <>
                    <Button appearance="subtle" icon={<ResizeImageRegular />} disabled={operationsDisabled || busyKey === asset.key} onClick={() => void compressTemp(asset)}>{t('assets.compressCache')}</Button>
                    <RenameAssetPopover
                      initialFilename={asset.filename}
                      busy={operationsDisabled || busyKey === asset.key}
                      source={asset.kind}
                      onConfirm={(filename) => renameTemp(asset, filename)}
                    />
                  </>
                ) : null}
                {asset.kind === 'temp' ? (
                  <DeleteAssetPopover busy={operationsDisabled || busyKey === asset.key} onConfirm={() => removeTemp(asset)} />
                ) : onSourceAssetDelete ? (
                  <DeleteAssetPopover busy={operationsDisabled} onConfirm={() => onSourceAssetDelete?.(asset)} />
                ) : null}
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
  const styles = useStyles()
  const { t } = useTranslation()
  const [filename, setFilename] = useState(asset.filename)
  const duplicate = existingFilenames.includes(filename.trim())
  return (
    <Dialog open onOpenChange={(_, data) => !data.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{t('assets.renameSourceAsset')}</DialogTitle>
          <DialogContent>
            <Text>{t('assets.renameSourceDescription')}</Text>
            <Input value={filename} onChange={(_, data) => setFilename(data.value)} style={{margin: '10px 0px 0px 0px'}} />
            {duplicate ? <Text>{t('assets.filenameDuplicate')}</Text> : null}
            <Popover>
              <PopoverTrigger disableButtonEnhancement>
                <Button appearance="primary" disabled={!filename.trim() || filename === asset.filename || duplicate} style={{margin: '10px 0px 0px 10px'}}>{t('assets.renameSourceAsset')}</Button>
              </PopoverTrigger>
              <PopoverSurface className={styles.popoverSurface}>
                <Text weight="semibold">{t('assets.confirmRenameTitle')}</Text>
                <Text>{t('assets.confirmRenameDescription')}</Text>
                <div className={styles.confirmActions}>
                  <Button onClick={onClose}>{t('actions.cancel')}</Button>
                  <Button appearance="primary" onClick={() => onConfirm(filename)}>{t('actions.confirm')}</Button>
                </div>
              </PopoverSurface>
            </Popover>
          </DialogContent>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}

function RenameAssetPopover({
  initialFilename,
  source,
  busy,
  onConfirm,
}: {
  initialFilename: string
  source: 'source' | 'temp'
  busy?: boolean
  onConfirm: (filename: string) => void
}) {
  const styles = useStyles()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [filename, setFilename] = useState(initialFilename)
  const unchanged = filename.trim() === initialFilename
  return (
    <Popover open={open} onOpenChange={(_, data) => setOpen(data.open)}>
      <PopoverTrigger disableButtonEnhancement>
        <Button appearance="subtle" icon={<RenameRegular />} disabled={busy}>{t('actions.rename')}</Button>
      </PopoverTrigger>
      <PopoverSurface className={styles.popoverSurface}>
        <Text weight="semibold">{source === 'source' ? t('assets.renameSourceAsset') : t('assets.renameTempAsset')}</Text>
        {source === 'source' ? <Text>{t('assets.renameSourceWarning')}</Text> : null}
        <Input value={filename} onChange={(_, data) => setFilename(data.value)} />
        <div className={styles.confirmActions}>
          <Button onClick={() => setOpen(false)}>{t('actions.cancel')}</Button>
          <Button appearance="primary" onClick={() => { setOpen(false); onConfirm(filename.trim()) }} disabled={!filename.trim() || unchanged || busy}>
            {t('actions.confirm')}
          </Button>
        </div>
      </PopoverSurface>
    </Popover>
  )
}

function DeleteAssetPopover({ busy, onConfirm }: { busy?: boolean; onConfirm: () => void }) {
  const styles = useStyles()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  return (
    <Popover open={open} onOpenChange={(_, data) => setOpen(data.open)}>
      <PopoverTrigger disableButtonEnhancement>
        <Button appearance="primary" className={styles.dangerPrimaryButton} icon={<DeleteRegular />} disabled={busy}>
          {t('actions.delete')}
        </Button>
      </PopoverTrigger>
      <PopoverSurface className={styles.popoverSurface}>
        <Text weight="semibold">{t('assets.confirmDeleteTitle')}</Text>
        <Text>{t('assets.confirmDeleteDescription')}</Text>
        <div className={styles.confirmActions}>
          <Button appearance="secondary" onClick={() => setOpen(false)}>{t('actions.close')}</Button>
          <Button appearance="primary" className={styles.dangerPrimaryButton} icon={<DeleteRegular />} onClick={() => { setOpen(false); onConfirm() }}>
            {t('actions.delete')}
          </Button>
        </div>
      </PopoverSurface>
    </Popover>
  )
}
