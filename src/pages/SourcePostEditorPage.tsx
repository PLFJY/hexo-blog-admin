import { getUserFacingErrorMessage } from '../lib/errorMessage'
import { Body1, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, FluentProvider, Input, Text, Title1, Title2, makeStyles, mergeClasses, tokens, webDarkTheme, webLightTheme } from '@fluentui/react-components'
import { ArrowLeftRegular, DeleteRegular, RocketRegular, SaveRegular } from '@fluentui/react-icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router'
import { useAdminBackground } from '../app/AdminBackgroundContext'
import { useAppTheme } from '../app/themeContext'
import { ArticleMarkdownWorkspace } from '../components/ArticleMarkdownWorkspace'
import { ArticleAuxiliaryTabs } from '../components/ArticleAuxiliaryTabs'
import { ArticlePropertiesPanel } from '../components/ArticlePropertiesPanel'
import { DocumentCommandBar } from '../components/DocumentCommandBar'
import type { MarkdownEditRequest } from '../components/MarkdownEditor'
import { appendMarkdownEditRequest, consumeMarkdownEditRequest, createMarkdownEditRequestId } from '../lib/markdownEditRequest'
import { getEditorDocumentStatus } from '../lib/editorDocumentStatus'
import { EditorConflictResolverDialog } from '../components/EditorConflictResolverDialog'
import { ErrorState } from '../components/ErrorState'
import { ContentPresence } from '../components/ContentPresence'
import { LoadingState } from '../components/LoadingState'
import { PendingIcon } from '../components/PendingIcon'
import type { MermaidRenderError } from '../components/MarkdownPreview'
import { MarkdownAssetPanel } from '../components/MarkdownAssetPanel'
import type { MarkdownAssetPanelHandle } from '../components/MarkdownAssetPanel'
import { ApiError, getJson, sendJson } from '../lib/apiClient'
import { decideEditorConflict } from '../lib/editorConflict'
import { copyEditorSnapshot, deleteEditorSnapshot, readEditorSnapshot, writeEditorSnapshot } from '../lib/editorSnapshot'
import { resolveMarkdownResourceUrl } from '../lib/markdownResource'
import { useEditorSnapshotPersistence } from '../lib/useEditorSnapshotPersistence'
import { createTemporaryDraftSessionId, watchTemporaryDraftSession } from '../lib/draftSessionIdentity'
import { validateMermaidMarkdown } from '../lib/mermaidValidation'
import type { PublicConfigResponse } from '../shared/apiTypes'
import type { DraftAsset, DraftAssetListResponse } from '../shared/assetTypes'
import type { DraftRecord } from '../shared/draftTypes'
import { extractFrontMatterTitle } from '../shared/frontMatter'
import { getCachedAdminIndex, setCachedAdminIndex } from '../lib/indexCache'
import type { PostTreeResponse } from '../shared/postTypes'
import { replaceMarkdownImagePaths } from '../shared/markdownAssets'
import { createAssetFingerprint, createPublishBinding } from '../shared/publishBinding'
import type { PostAssetIndexResponse, PostContentResponse, PublishPostResponse } from '../shared/postTypes'
import type { PostAsset } from '../shared/postTypes'
import { usePageStyles } from './pageStyles'

const useSourceEditorStyles = makeStyles({
  headerRow: {
    display: 'grid',
    gap: tokens.spacingVerticalS,
    minWidth: 0,
    width: '100%',
    maxWidth: '100%',
    '& h1, & span': {
      overflowWrap: 'anywhere',
    },
  },
  statusPanel: {
    display: 'grid',
    gap: tokens.spacingVerticalS,
    padding: `${tokens.spacingVerticalM} ${tokens.spacingHorizontalL}`,
    border: `1px solid ${tokens.colorBrandStroke1}`,
    borderLeft: `4px solid ${tokens.colorBrandForeground1}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorBrandBackground2,
    minWidth: 0,
    overflowWrap: 'anywhere',
  },
  auxiliaryPanel: {
    display: 'grid',
    gap: tokens.spacingVerticalM,
    minWidth: 0,
  },
  dangerPrimaryButton: {
    color: tokens.colorNeutralForegroundOnBrand,
    backgroundColor: tokens.colorPaletteRedBackground3,
    ':hover': { color: tokens.colorNeutralForegroundOnBrand, backgroundColor: tokens.colorPaletteRedForeground1 },
    ':disabled': {
      backgroundColor: tokens.colorNeutralBackgroundDisabled,
      color: tokens.colorNeutralForegroundDisabled,
      borderTopColor: tokens.colorNeutralStrokeDisabled,
      borderRightColor: tokens.colorNeutralStrokeDisabled,
      borderBottomColor: tokens.colorNeutralStrokeDisabled,
      borderLeftColor: tokens.colorNeutralStrokeDisabled,
    },
  },
  overlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 1000,
    display: 'grid',
    placeItems: 'center',
    padding: tokens.spacingHorizontalM,
    backgroundColor: 'rgba(0, 0, 0, 0.48)',
    minHeight: '100dvh',
  },
  decisionPanel: {
    display: 'grid',
    gap: tokens.spacingVerticalL,
    width: 'min(560px, 100%)',
    maxHeight: 'calc(100dvh - 32px)',
    overflowY: 'auto',
    padding: tokens.spacingVerticalXL,
    borderRadius: tokens.borderRadiusLarge,
    boxShadow: tokens.shadow64,
    backgroundColor: tokens.colorNeutralBackground1,
    boxSizing: 'border-box',
    '@media (max-width: 480px)': {
      padding: tokens.spacingVerticalL,
    },
  },
  decisionActions: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: tokens.spacingHorizontalM,
    '@media (max-width: 480px)': {
      flexDirection: 'column',
      alignItems: 'stretch',
    },
  },
  confirmSurface: { display: 'grid', gap: tokens.spacingVerticalM, width: 'min(320px, 90vw)' },
  directPublishSurface: { width: 'min(560px, calc(100vw - 32px))', maxWidth: 'min(560px, calc(100vw - 32px))' },
  directPublishContent: { display: 'grid', gap: tokens.spacingVerticalS, minWidth: 0, '& > span': { overflowWrap: 'anywhere' } },
  changeIdSurface: { width: 'min(520px, 92vw)' },
  changeIdContent: { display: 'grid', gap: tokens.spacingVerticalM },
})

type State =
  | { status: 'loading' }
  | {
      status: 'ready'
      post: PostContentResponse
      markdown: string
      baseMarkdown: string
      baseRevision?: string
      assets: DraftAsset[]
      sourceAssets: PostAsset[]
      publicConfig?: PublicConfigResponse
      editRequests?: MarkdownEditRequest[]
      settledPropertyRequestId?: string
      message?: string
      savedDraft?: DraftRecord
      assetObjectUrls: Record<string, string>
      changingId?: boolean
      committing?: boolean
      savingDraft?: boolean
      assetOperationsInFlight?: boolean
      publishingDirectly?: boolean
      directPublishConfirmOpen?: boolean
      conflict?: {
        legacy?: boolean
        cloudMarkdown: string
        localMarkdown: string
        baseMarkdown?: string
        cloudRevision?: string
        cloudPost?: PostContentResponse
      }
    }
  | { status: 'missing'; relativeId: string }
  | { status: 'error'; message: string }

const sourceSnapshotScope = (relativeId: string, sessionId: string) => `source:${relativeId}:session:${sessionId}`

export function SourcePostEditorPage() {
  const styles = usePageStyles()
  const localStyles = useSourceEditorStyles()
  const { t } = useTranslation()
  const { assetPublicUrlDebug } = useAdminBackground()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const relativeId = params.get('relativeId') ?? ''
  const activeRelativeIdRef = useRef(relativeId)
  activeRelativeIdRef.current = relativeId
  const renamedFrom = params.get('renamedFrom') ?? ''
  const [sessionId, setSessionId] = useState(() => createTemporaryDraftSessionId())
  const [sessionReady, setSessionReady] = useState(false)
  const [state, setState] = useState<State>({ status: 'loading' })
  const [postIndex, setPostIndex] = useState<PostTreeResponse | null>(() => getCachedAdminIndex())
  const [deleteConfirmationOpen, setDeleteConfirmationOpen] = useState(false)
  const [changeIdOpen, setChangeIdOpen] = useState(false)
  const recoveryFailureMessage = t('conflict.recoverySaveFailed')
  const showRecoverySaveFailure = useCallback(() => {
    setState((current) => current.status === 'ready' && current.message !== recoveryFailureMessage
      ? { ...current, message: recoveryFailureMessage }
      : current)
  }, [recoveryFailureMessage])
  const assetOperationsInFlightRef = useRef(false)
  const [mermaidErrors, setMermaidErrors] = useState<MermaidRenderError[]>([])
  const [mermaidRenderErrors, setMermaidRenderErrors] = useState<MermaidRenderError[]>([])
  const markdownRef = useRef('')
  markdownRef.current = state.status === 'ready' ? state.markdown : ''
  const assetPanelRef = useRef<MarkdownAssetPanelHandle>(null)
  const saveDraftInFlightRef = useRef(false)
  const operationInFlightRef = useRef(false)
  const editorComposingRef = useRef(false)
  const onCompositionStateChange = useCallback((composing: boolean) => {
    editorComposingRef.current = composing
  }, [])
  const blockOperationDuringComposition = useCallback(() => {
    if (!editorComposingRef.current) return false
    setState((current) => current.status === 'ready'
      ? { ...current, message: t('editor.finishCompositionBeforeAction') }
      : current)
    return true
  }, [t])
  const reportAssetOperationBusy = useCallback((busy: boolean) => {
    assetOperationsInFlightRef.current = busy
    setState((current) => current.status === 'ready' && current.assetOperationsInFlight !== busy
      ? { ...current, assetOperationsInFlight: busy }
      : current)
  }, [])
  const recoverySnapshotRef = useRef<Parameters<typeof writeEditorSnapshot>[0] | null>(null)
  const recoverySnapshot: Parameters<typeof writeEditorSnapshot>[0] | null = state.status === 'ready'
    ? {
        scope: sourceSnapshotScope(state.post.post.relativeId, sessionId),
        source: 'source',
        markdown: state.conflict?.localMarkdown ?? state.markdown,
        baseMarkdown: state.baseMarkdown,
        baseRevision: state.baseRevision,
      }
    : null
  const activeSnapshotScope = sourceSnapshotScope(state.status === 'ready' ? state.post.post.relativeId : relativeId, sessionId)
  const { status: recoveryStatus } = useEditorSnapshotPersistence(recoverySnapshotRef, recoverySnapshot, showRecoverySaveFailure, activeSnapshotScope)
  const documentStatus = getEditorDocumentStatus({
    hasConflict: Boolean(state.status === 'ready' && state.conflict),
    busy: state.status === 'ready' && !state.directPublishConfirmOpen
      ? state.savingDraft ? t('actions.saving') : state.publishingDirectly ? t('actions.publishing') : state.committing || state.changingId ? t('actions.submitting') : undefined
      : undefined,
    cloudSaved: state.status === 'ready' && state.markdown === state.baseMarkdown,
    recovery: recoveryStatus,
    labels: {
      conflict: t('editor.documentConflict'),
      cloudSaved: t('editor.documentSaved'),
      unsaved: t('editor.documentUnsaved'),
      unsavedLocalSaved: t('editor.documentUnsavedLocalSaved'),
      localSaving: t('editor.recovery.savingLocally'),
      recoveryFailed: t('states.recoverySaveFailed'),
    },
  })

  useEffect(() => {
    setSessionReady(false)
    return watchTemporaryDraftSession(sessionId, (duplicate) => {
      if (duplicate) {
        const nextSessionId = createTemporaryDraftSessionId(true)
        copyEditorSnapshot(sourceSnapshotScope(relativeId, sessionId), sourceSnapshotScope(relativeId, nextSessionId))
        setSessionId(nextSessionId)
      }
      else setSessionReady(true)
    })
  }, [relativeId, sessionId])

  useEffect(() => {
    if (!sessionReady) return undefined
    let disposed = false
    queueMicrotask(() => {
      if (disposed) return

      if (!relativeId) {
        setState({ status: 'error', message: 'relativeId is required' })
        return
      }
      void getJson<PostTreeResponse>('/posts/tree').then((index) => {
        if (disposed) return
        setCachedAdminIndex(index)
        setPostIndex(index)
      }).catch(() => undefined)
      setState({ status: 'loading' })
      void Promise.all([
        getJson<PostContentResponse>(`/posts/content?relativeId=${encodeURIComponent(relativeId)}`),
        getJson<PublicConfigResponse>('/config/public'),
        getJson<DraftAssetListResponse>(`/assets?draftId=${encodeURIComponent(relativeId)}&relativeId=${encodeURIComponent(relativeId)}`).catch(() => ({ manifest: { assets: [] } })),
        getJson<PostAssetIndexResponse>(`/posts/assets?relativeId=${encodeURIComponent(relativeId)}`).catch(() => ({ relativeId, assets: [] })),
      ])
        .then(([post, publicConfig, assetResponse, sourceAssetResponse]) => {
          if (disposed) return
          const snapshotScope = sourceSnapshotScope(relativeId, sessionId)
          let snapshot = readEditorSnapshot(snapshotScope)
          if (snapshot.kind === 'none') {
            const legacySnapshot = readEditorSnapshot(`source:${relativeId}`)
            if (legacySnapshot.kind === 'v2' && legacySnapshot.snapshot.source === 'source') {
              if (writeEditorSnapshot({ ...legacySnapshot.snapshot, scope: snapshotScope })) {
                deleteEditorSnapshot(`source:${relativeId}`)
                snapshot = readEditorSnapshot(snapshotScope)
              }
            } else if (legacySnapshot.kind === 'legacy') {
              if (writeEditorSnapshot({
                scope: snapshotScope,
                source: 'source',
                markdown: legacySnapshot.snapshot.markdown,
                baseMarkdown: post.markdown,
                baseRevision: post.sha,
              })) deleteEditorSnapshot(`source:${relativeId}`)
              snapshot = legacySnapshot
            }
          }
          const decision = decideEditorConflict({ cloudMarkdown: post.markdown, snapshot })
          let markdown = post.markdown
          let message: string | undefined
          let conflict: Extract<State, { status: 'ready' }>['conflict']
          if (decision.kind === 'use-cloud') {
            deleteEditorSnapshot(snapshotScope)
            if (decision.reason === 'local-behind-cloud') message = t('conflict.localBehindCloud')
          } else if (decision.kind === 'use-local') {
            markdown = decision.localMarkdown
            message = t('conflict.safeLocalRestored')
          } else if (decision.kind === 'legacy-snapshot') {
            conflict = { legacy: true, cloudMarkdown: post.markdown, localMarkdown: decision.localMarkdown }
            message = t('conflict.legacySnapshotDescription')
          } else {
            conflict = { baseMarkdown: decision.baseMarkdown, cloudMarkdown: decision.cloudMarkdown, localMarkdown: decision.localMarkdown }
            message = t('conflict.conflictDetected')
          }
          setState({
            status: 'ready',
            post,
            markdown,
            baseMarkdown: post.markdown,
            baseRevision: post.sha,
            assets: assetResponse.manifest.assets,
            sourceAssets: sourceAssetResponse.assets,
            publicConfig,
            assetObjectUrls: {},
            message,
            conflict,
          })
        })
        .catch((error: unknown) => {
          if (disposed) return
          if (error instanceof ApiError && error.status === 404) {
            setState({ status: 'missing', relativeId })
          } else {
            setState({ status: 'error', message: getUserFacingErrorMessage(error) })
          }
        })
    })

    return () => {
      disposed = true
    }
  }, [relativeId, sessionId, sessionReady])

  const resolveResourceUrl = useMemo(() => {
    if (state.status !== 'ready') return undefined
    return (src: string) =>
      resolveMarkdownResourceUrl({
        src,
        relativeId: state.post.post.relativeId,
        publicConfig: state.publicConfig,
        assets: state.assets,
        sourceAssets: state.sourceAssets,
        assetObjectUrls: state.assetObjectUrls,
        debugPublicUrl: assetPublicUrlDebug,
      })
  }, [
    assetPublicUrlDebug,
    state.status === 'ready' ? state.post.post.relativeId : '',
    state.status === 'ready' ? state.publicConfig : undefined,
    state.status === 'ready' ? state.assets : undefined,
    state.status === 'ready' ? state.sourceAssets : undefined,
    state.status === 'ready' ? state.assetObjectUrls : undefined,
  ])

  if (state.status === 'loading') return <LoadingState />
  if (state.status === 'missing') {
    return (
      <section className={styles.page}>
        <header className={styles.header}>
          <div>
            <Button appearance="subtle" icon={<ArrowLeftRegular />} onClick={() => navigate('/posts')}>
              {t('actions.back')}
            </Button>
          </div>
          <Title1>{t('posts.postNotFoundTitle')}</Title1>
          <Body1>{state.relativeId}</Body1>
        </header>
        <section className={styles.card}>
          <div style={{ display: 'grid', gap: tokens.spacingVerticalM, justifyItems: 'start' }}>
            <Text>{t('posts.postNotFoundDescription')}</Text>
            <Button icon={<ArrowLeftRegular />} onClick={() => navigate('/posts')} appearance='primary'>
              {t('posts.backToPosts')}
            </Button>
          </div>
        </section>
      </section>
    )
  }
  if (state.status === 'error') return <ErrorState message={state.message} onRetry={() => window.location.reload()} />

  const loadLatestPostConflict = async (operationRelativeId: string, error: unknown) => {
    if (!(error instanceof ApiError) || error.status !== 409 || typeof error.payload !== 'object' || error.payload === null
      || (error.payload as { code?: unknown }).code !== 'GITHUB_FILE_CHANGED') return false
    try {
      const cloudPost = await getJson<PostContentResponse>(`/posts/content?relativeId=${encodeURIComponent(operationRelativeId)}`)
      setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
        ? {
            ...current,
            committing: false,
            publishingDirectly: false,
            changingId: false,
            conflict: {
              baseMarkdown: current.baseMarkdown,
              cloudMarkdown: cloudPost.markdown,
              localMarkdown: current.markdown,
              cloudRevision: cloudPost.sha,
              cloudPost,
            },
            message: t('conflict.conflictDetected'),
          }
        : current)
      return true
    } catch {
      return false
    }
  }

  const resolveCommittedMarkdownSha = async (operationRelativeId: string, markdown: string, sha?: string) => {
    if (sha) return sha
    try {
      const latest = await getJson<PostContentResponse>(`/posts/content?relativeId=${encodeURIComponent(operationRelativeId)}`)
      return latest.markdown === markdown ? latest.sha : undefined
    } catch {
      return undefined
    }
  }

  const setMarkdown = (markdown: string) => setState((current) => (current.status === 'ready' && !current.committing && !current.publishingDirectly ? { ...current, markdown, message: undefined } : current))
  const insertMarkdown = (text: string, anchorId?: string) => {
    if (state.status !== 'ready' || state.committing || state.publishingDirectly) return undefined
    const id = createMarkdownEditRequestId()
    setState((current) => current.status === 'ready' && !current.committing && !current.publishingDirectly
      ? appendMarkdownEditRequest(current, { id, documentKey: current.post.post.relativeId, kind: 'insert', text, anchorId })
      : current)
    return id
  }
  const replaceMarkdownPath = (oldPath: string, newPath: string, oldFilename?: string, newFilename?: string) => {
    if (operationInFlightRef.current) return
    void oldFilename
    void newFilename
    setState((current) => (current.status === 'ready'
      ? {
          ...current,
          markdown: replaceMarkdownImagePaths(current.markdown, oldPath, newPath),
          message: undefined,
          editRequests: [...(current.editRequests ?? []), { id: createMarkdownEditRequestId(), documentKey: current.post.post.relativeId, kind: 'replace-image-path', oldPath, newPath }],
        }
      : current))
  }
  const renameSourceAsset = (asset: PostAsset, filename: string) => {
    if (blockOperationDuringComposition()) return
    if (operationInFlightRef.current || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || state.committing || state.publishingDirectly || state.changingId || state.savingDraft) return
    operationInFlightRef.current = true
    const operationRelativeId = state.post.post.relativeId
    const submittedMarkdown = markdownRef.current
    setState((current) => current.status === 'ready' ? { ...current, committing: true, message: t('assets.submittingRename') } : current)
    void sendJson<{ commitSha: string; markdownSha?: string; markdown: string; asset: PostAsset }>('/posts/asset/rename', 'POST', {
      relativeId: operationRelativeId,
      repoPath: asset.repoPath,
      expectedAssetSha: asset.sha,
      filename,
      markdown: submittedMarkdown,
      expectedSha: state.baseRevision,
    })
      .then(async (response) => {
        const baseRevision = await resolveCommittedMarkdownSha(operationRelativeId, response.markdown, response.markdownSha)
        setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
          ? appendMarkdownEditRequest({ ...current, markdown: response.markdown, baseMarkdown: response.markdown, baseRevision, sourceAssets: current.sourceAssets.map((item) => item.repoPath === asset.repoPath ? response.asset : item), committing: false, message: baseRevision ? t('assets.renameCommitSuccess', { commitSha: response.commitSha }) : t('posts.sourceRevisionMissing') }, { id: createMarkdownEditRequestId(), documentKey: operationRelativeId, kind: 'replace-document', markdown: response.markdown, expectedMarkdown: submittedMarkdown, source: 'asset-operation' })
          : current)
      })
      .catch(async (error: unknown) => {
        if (await loadLatestPostConflict(operationRelativeId, error)) return
        setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
          ? { ...current, committing: false, message: getUserFacingErrorMessage(error) }
          : current)
      })
      .finally(() => { operationInFlightRef.current = false })
  }
  const deleteSourceAsset = (asset: PostAsset) => {
    if (blockOperationDuringComposition()) return
    if (operationInFlightRef.current || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || state.committing || state.publishingDirectly || state.changingId || state.savingDraft) return
    operationInFlightRef.current = true
    const operationRelativeId = state.post.post.relativeId
    const submittedMarkdown = markdownRef.current
    setState((current) => current.status === 'ready' ? { ...current, committing: true, message: t('assets.submittingDelete') } : current)
    void sendJson<{ commitSha: string; markdownSha?: string; markdown: string }>('/posts/asset/delete', 'POST', {
      relativeId: operationRelativeId,
      repoPath: asset.repoPath,
      markdownPath: asset.markdownPath,
      expectedAssetSha: asset.sha,
      markdown: submittedMarkdown,
      expectedSha: state.baseRevision,
    })
      .then(async (response) => {
        const baseRevision = await resolveCommittedMarkdownSha(operationRelativeId, response.markdown, response.markdownSha)
        setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
          ? appendMarkdownEditRequest({ ...current, markdown: response.markdown, baseMarkdown: response.markdown, baseRevision, sourceAssets: current.sourceAssets.filter((item) => item.repoPath !== asset.repoPath), committing: false, message: baseRevision ? t('assets.deleteCommitSuccess', { commitSha: response.commitSha }) : t('posts.sourceRevisionMissing') }, { id: createMarkdownEditRequestId(), documentKey: operationRelativeId, kind: 'replace-document', markdown: response.markdown, expectedMarkdown: submittedMarkdown, source: 'asset-operation' })
          : current)
      })
      .catch(async (error: unknown) => {
        if (await loadLatestPostConflict(operationRelativeId, error)) return
        setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
          ? { ...current, committing: false, message: getUserFacingErrorMessage(error) }
          : current)
      })
      .finally(() => { operationInFlightRef.current = false })
  }
  const saveAsDraft = () => {
    if (blockOperationDuringComposition()) return
    if (state.editRequests?.length || saveDraftInFlightRef.current || operationInFlightRef.current || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || state.savingDraft || state.committing || state.publishingDirectly || state.changingId) return
    saveDraftInFlightRef.current = true
    const operationRelativeId = state.post.post.relativeId
    const submittedMarkdown = markdownRef.current
    const snapshotBase = state.baseMarkdown
    const snapshotRevision = state.baseRevision
    setState((current) => current.status === 'ready' ? { ...current, savingDraft: true, message: undefined } : current)
    void sendJson<DraftRecord>('/drafts', 'POST', {
      relativeId: operationRelativeId,
      sourceRelativeId: operationRelativeId,
      sourceRevision: state.baseRevision,
      title: extractFrontMatterTitle(submittedMarkdown),
      markdown: submittedMarkdown,
    })
      .then((draft) => {
        saveDraftInFlightRef.current = false
        if (activeRelativeIdRef.current !== operationRelativeId) return
        let recoveryStored = true
        const snapshotScope = sourceSnapshotScope(relativeId, sessionId)
        if (markdownRef.current === submittedMarkdown) deleteEditorSnapshot(snapshotScope)
        else recoveryStored = writeEditorSnapshot({ scope: snapshotScope, source: 'source', markdown: markdownRef.current, baseMarkdown: snapshotBase, baseRevision: snapshotRevision })
        setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
          ? { ...current, savedDraft: draft, savingDraft: false, message: recoveryStored ? t('drafts.saved') : recoveryFailureMessage, assets: current.assets.map((asset) => ({ ...asset, draftId: draft.id })) }
          : current)
      })
      .catch((error: unknown) => {
        saveDraftInFlightRef.current = false
        setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
          ? { ...current, savingDraft: false, message: getUserFacingErrorMessage(error) }
          : current)
      })
  }
  const publishDirectly = async () => {
    if (blockOperationDuringComposition()) return
    if (state.status !== 'ready' || state.editRequests?.length || state.publishingDirectly || state.committing || state.changingId || state.savingDraft || state.assetOperationsInFlight || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || operationInFlightRef.current || saveDraftInFlightRef.current) return
    const operationRelativeId = state.post.post.relativeId
    const markdown = state.markdown
    operationInFlightRef.current = true
    setState((current) => current.status === 'ready'
      ? { ...current, publishingDirectly: true, message: t('posts.directPublishing') }
      : current)
    try {
      const errors = await validateMermaidMarkdown(markdown)
      if (activeRelativeIdRef.current !== operationRelativeId) return
      if (markdownRef.current !== markdown) {
        setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
          ? { ...current, publishingDirectly: false, message: t('posts.mermaidPublishRetry') }
          : current)
        return
      }
      setMermaidErrors(errors)
      if (errors.length > 0) {
        setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
          ? { ...current, publishingDirectly: false, message: t('posts.mermaidPublishBlocked') }
          : current)
        return
      }
      if (!state.baseRevision) {
        setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
          ? { ...current, publishingDirectly: false, message: t('posts.sourceRevisionMissing') }
          : current)
        return
      }
      const assetFingerprint = await createAssetFingerprint(state.assets)
      const operationBinding = await createPublishBinding({
        operationKind: 'source-post', repository: `${state.publicConfig?.GITHUB_OWNER ?? ''}/${state.publicConfig?.GITHUB_REPO ?? ''}`,
        branch: state.publicConfig?.GITHUB_BRANCH ?? '', documentId: operationRelativeId, generationId: state.baseRevision,
        revision: 0, relativeId: operationRelativeId, sourceRevision: state.baseRevision,
        markdown, assetFingerprint,
      })
      const response = await sendJson<PublishPostResponse>('/posts/publish', 'POST', {
        relativeId: operationRelativeId,
        markdown,
        expectedSha: state.baseRevision,
        assetFingerprint,
        operationBinding,
        operationId: `source-post-${operationBinding}`,
      })
      let committedBlobSha = response.markdownSha
      if (!committedBlobSha) {
        const latest = await getJson<PostContentResponse>(`/posts/content?relativeId=${encodeURIComponent(operationRelativeId)}`).catch(() => undefined)
        if (latest?.markdown === response.markdown) committedBlobSha = latest.sha
      }
      if (!response.cleanupPending) deleteEditorSnapshot(sourceSnapshotScope(operationRelativeId, sessionId))
      setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
        ? appendMarkdownEditRequest({
            ...current,
            markdown: response.markdown,
            baseMarkdown: response.markdown,
            baseRevision: committedBlobSha,
            assets: response.cleanupPending ? current.assets : [],
            assetObjectUrls: response.cleanupPending ? current.assetObjectUrls : {},
            publishingDirectly: false,
            directPublishConfirmOpen: false,
            message: response.cleanupPending
              ? t('drafts.publishCleanupPending')
              : committedBlobSha
                ? t('posts.directPublishSuccess', { commitSha: response.commitSha })
                : t('posts.sourceRevisionMissing'),
          }, { id: createMarkdownEditRequestId(), documentKey: operationRelativeId, kind: 'replace-document', markdown: response.markdown, expectedMarkdown: markdown, source: 'server-response' })
        : current)
    } catch (error) {
      if (await loadLatestPostConflict(operationRelativeId, error)) {
        setState((current) => current.status === 'ready' ? { ...current, directPublishConfirmOpen: false } : current)
        return
      }
      setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
        ? {
            ...current,
            publishingDirectly: false,
            message: getUserFacingErrorMessage(error),
          }
        : current)
    } finally {
      operationInFlightRef.current = false
    }
  }
  const deletePost = () => {
    if (blockOperationDuringComposition()) return
    if (operationInFlightRef.current || saveDraftInFlightRef.current || state.assetOperationsInFlight || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || state.committing || state.publishingDirectly || state.changingId || state.savingDraft) return
    operationInFlightRef.current = true
    const operationRelativeId = state.post.post.relativeId
    void sendJson<{ commitSha: string }>('/posts/delete', 'POST', { relativeId: state.post.post.relativeId, expectedSha: state.baseRevision })
      .then((response) => {
        if (activeRelativeIdRef.current !== operationRelativeId) return
        deleteEditorSnapshot(sourceSnapshotScope(relativeId, sessionId))
        setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
          ? { ...current, message: t('posts.deleteSuccess', { commitSha: response.commitSha }) }
          : current)
        navigate('/posts')
      })
      .catch(async (error: unknown) => {
        if (await loadLatestPostConflict(operationRelativeId, error)) return
        setState((current) => current.status === 'ready' && current.post.post.relativeId === operationRelativeId
          ? { ...current, message: getUserFacingErrorMessage(error) }
          : current)
      })
      .finally(() => { operationInFlightRef.current = false })
  }
  const resolveConflictWithCloud = () => {
    if (blockOperationDuringComposition()) return
    const conflict = state.conflict
    if (!conflict) return
    const markdown = conflict.cloudMarkdown
    const expectedMarkdown = markdownRef.current
    setState(appendMarkdownEditRequest({
      ...state,
      markdown,
      conflict: undefined,
      message: undefined,
      baseMarkdown: markdown,
      baseRevision: conflict.cloudRevision ?? state.baseRevision,
      post: conflict.cloudPost ?? state.post,
    }, { id: createMarkdownEditRequestId(), documentKey: state.post.post.relativeId, kind: 'replace-document', markdown, expectedMarkdown, source: 'conflict-resolution-cloud' }))
  }
  const resolveConflictWithLocal = (markdown = state.conflict?.localMarkdown ?? state.markdown, message = t('conflict.cloudBehindLocal')) => {
    if (blockOperationDuringComposition()) return
    const conflict = state.conflict
    const baseMarkdown = conflict?.cloudMarkdown ?? state.baseMarkdown
    const baseRevision = conflict?.cloudRevision ?? state.baseRevision
    const post = conflict?.cloudPost ?? state.post
    const recoveryStored = writeEditorSnapshot({
      scope: sourceSnapshotScope(relativeId, sessionId),
      source: 'source',
      markdown,
      baseMarkdown,
      baseRevision,
    })
    const expectedMarkdown = markdownRef.current
    setState(appendMarkdownEditRequest({ ...state, post, markdown, conflict: undefined, message: recoveryStored ? message : recoveryFailureMessage, baseMarkdown, baseRevision }, { id: createMarkdownEditRequestId(), documentKey: post.post.relativeId, kind: 'replace-document', markdown, expectedMarkdown, source: 'conflict-resolution-local' }))
  }
  return (
    <ContentPresence fadeOnly>
    <section className={mergeClasses(styles.page, styles.editorWorkspacePage)}>
      {mermaidErrors.length + mermaidRenderErrors.length > 0 ? (
        <section className={styles.pageBanner} role="alert" aria-live="polite">
          <Text weight="semibold">{t('editor.mermaidStatus')}</Text>
          {[...mermaidErrors, ...mermaidRenderErrors].map((error, index) => (
            <Text key={`${error.kind}-${error.index}-${error.line ?? 'unknown'}-${index}`}>
              {error.line ? `${t('editor.lineNumber', { line: error.line })} ` : ''}{error.message}
            </Text>
          ))}
        </section>
      ) : null}
      {state.conflict ? (
        <EditorConflictResolverDialog
          open
          title={state.conflict.legacy ? t('conflict.legacySnapshotTitle') : t('conflict.title')}
          cloudLabel={t('conflict.cloudVersion')}
          localLabel={t('conflict.localVersion')}
          cloudMarkdown={state.conflict.cloudMarkdown}
          localMarkdown={state.conflict.localMarkdown}
          legacy={state.conflict.legacy}
          onUseCloud={resolveConflictWithCloud}
          onUseLocal={() => resolveConflictWithLocal(state.conflict?.localMarkdown, state.conflict?.legacy ? t('conflict.legacySnapshotDescription') : t('conflict.cloudBehindLocal'))}
          onApplyMerged={(markdown) => resolveConflictWithLocal(markdown, t('conflict.safeLocalRestored'))}
        />
      ) : null}
      {state.savedDraft ? (
        <DraftSavedOverlay
          draft={state.savedDraft}
          onOpenDrafts={() => navigate('/drafts')}
          onContinueDraft={() => navigate(`/drafts/edit?draftId=${encodeURIComponent(state.savedDraft?.id ?? '')}`)}
          message={state.message}
        />
      ) : null}
      <ArticleMarkdownWorkspace
        commandBar={(
          <DocumentCommandBar
            backLabel={t('actions.back')}
            onBack={() => navigate('/posts')}
            title={state.post.post.title || state.post.post.relativeId}
            status={documentStatus}
            notice={state.savedDraft || state.directPublishConfirmOpen ? undefined : state.message}
            onDismissNotice={() => setState((current) => current.status === 'ready' ? { ...current, message: undefined } : current)}
            mobilePrimaryAction={<Button appearance="primary" size="small" icon={<PendingIcon pending={Boolean(state.savingDraft)}><SaveRegular /></PendingIcon>} onClick={saveAsDraft} disabled={Boolean(state.editRequests?.length) || state.committing || state.publishingDirectly || state.changingId || state.savingDraft || state.assetOperationsInFlight}>{t('posts.createDraft')}</Button>}
            mobileMoreActions={[
              { id: 'publish', label: t('posts.directPublish'), disabled: Boolean(state.editRequests?.length) || state.committing || state.publishingDirectly || state.changingId || state.savingDraft || state.assetOperationsInFlight || mermaidErrors.length > 0, onSelect: () => setState((current) => current.status === 'ready' && !current.editRequests?.length ? { ...current, directPublishConfirmOpen: true, message: undefined } : current) },
              { id: 'change-id', label: t('posts.changeId'), disabled: state.committing || state.publishingDirectly || state.savingDraft || state.changingId || state.assetOperationsInFlight, onSelect: () => setChangeIdOpen(true) },
              { id: 'delete', label: t('posts.deletePost'), disabled: state.committing || state.publishingDirectly || state.savingDraft || state.changingId || state.assetOperationsInFlight, onSelect: () => setDeleteConfirmationOpen(true) },
            ]}
            actions={<>
          <Button appearance="primary" icon={<PendingIcon pending={Boolean(state.savingDraft)}><SaveRegular /></PendingIcon>} onClick={saveAsDraft} disabled={Boolean(state.editRequests?.length) || state.committing || state.publishingDirectly || state.changingId || state.savingDraft || state.assetOperationsInFlight}>{t('posts.createDraft')}</Button>
          <Button
            icon={<PendingIcon pending={!state.directPublishConfirmOpen && Boolean(state.publishingDirectly)}><RocketRegular /></PendingIcon>}
            onClick={() => setState((current) => current.status === 'ready' ? { ...current, directPublishConfirmOpen: true, message: undefined } : current)}
            disabled={Boolean(state.editRequests?.length) || state.committing || state.publishingDirectly || state.changingId || state.savingDraft || state.assetOperationsInFlight || mermaidErrors.length > 0}
          >
            {t('posts.directPublish')}
          </Button>
          <DeletePostDialog open={deleteConfirmationOpen} onOpenChange={setDeleteConfirmationOpen} disabled={state.committing || state.publishingDirectly || state.savingDraft || state.changingId || state.assetOperationsInFlight} onConfirm={deletePost} />
          <ChangeIdDialog
            open={changeIdOpen}
            onOpenChange={setChangeIdOpen}
            currentRelativeId={state.post.post.relativeId}
            markdown={state.markdown}
            expectedSha={state.baseRevision}
            disabled={state.committing || state.publishingDirectly || state.savingDraft || state.changingId || state.assetOperationsInFlight}
            onStart={() => {
              if (blockOperationDuringComposition() || operationInFlightRef.current || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || saveDraftInFlightRef.current || state.committing || state.publishingDirectly || state.savingDraft) return false
              operationInFlightRef.current = true
              setState((current) => current.status === 'ready' && current.post.post.relativeId === state.post.post.relativeId
                ? { ...current, changingId: true }
                : current)
              return true
            }}
            onDone={(relativeId, markdown, commitSha) => {
              operationInFlightRef.current = false
              deleteEditorSnapshot(sourceSnapshotScope(state.post.post.relativeId, sessionId))
              setState((current) => current.status === 'ready' && current.post.post.relativeId === state.post.post.relativeId
                ? { ...current, markdown, baseMarkdown: markdown, changingId: false, message: t('posts.renameSuccess', { relativeId, commitSha }) }
                : current)
              navigate('/posts', {
                state: {
                  message: t('posts.renameSuccess', { relativeId, commitSha }),
                },
              })
            }}
            onError={async (error) => {
              operationInFlightRef.current = false
              if (await loadLatestPostConflict(state.post.post.relativeId, error)) return
              setState((current) => current.status === 'ready' && current.post.post.relativeId === state.post.post.relativeId
                ? { ...current, changingId: false, message: getUserFacingErrorMessage(error) }
                : current)
            }}
          />
            </>}
          />
        )}
        auxiliaryPanel={(controls) => (
          <ArticleAuxiliaryTabs
            selected={controls.selectedTab}
            onSelect={controls.onSelectTab}
            assets={(
              <div className={localStyles.auxiliaryPanel}>
            {assetPublicUrlDebug && renamedFrom && renamedFrom !== state.post.post.relativeId ? (
              <SourceIdDebugPanel sourceRelativeId={renamedFrom} currentRelativeId={state.post.post.relativeId} />
            ) : null}
        <MarkdownAssetPanel
          ref={assetPanelRef}
          documentKey={state.post.post.relativeId}
          relativeId={state.post.post.relativeId}
          draftId={state.post.post.relativeId}
          assetTargetType="source-post"
          assets={state.assets}
          sourceAssets={state.sourceAssets}
          onAssetsChange={(assets) => setState((current) => (current.status === 'ready' ? { ...current, assets } : current))}
          uploadDisabled={Boolean(state.savingDraft || state.committing || state.publishingDirectly || state.changingId)}
          operationsDisabled={Boolean(state.savingDraft || state.committing || state.publishingDirectly || state.changingId || state.assetOperationsInFlight)}
          onOperationBusyChange={reportAssetOperationBusy}
          onInsertMarkdown={insertMarkdown}
          onMarkdownPathReplace={replaceMarkdownPath}
          onSourceAssetRename={renameSourceAsset}
          onSourceAssetDelete={deleteSourceAsset}
        />
              </div>
            )}
            properties={(
              <ArticlePropertiesPanel
                markdown={state.markdown}
                relativeId={state.post.post.relativeId}
                tagOptions={postIndex?.tags ?? [...new Set((postIndex?.posts ?? []).flatMap((post) => post.tags ?? []))]}
                categoryOptions={postIndex?.categories ?? [...new Set((postIndex?.posts ?? []).flatMap((post) => post.categories ?? []))]}
                timeZone={postIndex?.site?.timezone}
                settledRequestId={state.settledPropertyRequestId}
                relativeIdEditable={false}
                disabled={Boolean(state.savingDraft || state.committing || state.publishingDirectly || state.changingId || state.assetOperationsInFlight)}
                onOpenChangeId={() => setChangeIdOpen(true)}
                onOpenYamlSource={controls.openSourceAtFrontMatter}
                onApply={(edits) => {
                  if (!edits.length) return undefined
                  const requestId = createMarkdownEditRequestId()
                  setState((current) => current.status === 'ready'
                    ? appendMarkdownEditRequest(current, {
                        id: requestId,
                        documentKey: state.post.post.relativeId,
                        kind: 'replace-front-matter-properties',
                        edits,
                      })
                    : current)
                  return requestId
                }}
              />
            )}
          />
        )}
        markdown={state.markdown}
        onChange={setMarkdown}
        resolveResourceUrl={resolveResourceUrl}
        assets={state.assets}
        onAssetObjectUrlsChange={(assetObjectUrls) =>
          setState((current) => (current.status === 'ready' ? { ...current, assetObjectUrls } : current))
        }
        editRequest={state.editRequests?.[0]}
        onEditConsumed={(id) => {
          const request = state.status === 'ready' ? state.editRequests?.find((item) => item.id === id) : undefined
          if (request?.kind === 'replace-document' && request.source === 'conflict-resolution-cloud') {
            deleteEditorSnapshot(sourceSnapshotScope(relativeId, sessionId))
          }
          setState((current) => {
            if (current.status !== 'ready') return current
            const request = current.editRequests?.find((item) => item.id === id)
            const next = consumeMarkdownEditRequest(current, id)
            return request?.kind === 'replace-front-matter-properties'
              ? { ...next, settledPropertyRequestId: id }
              : next
          })
        }}
        onEditRejected={(request, currentMarkdown) => {
          if (request.kind === 'replace-front-matter-properties') {
            setState((current) => current.status === 'ready' && current.editRequests?.some((item) => item.id === request.id)
              ? { ...consumeMarkdownEditRequest(current, request.id), markdown: currentMarkdown, settledPropertyRequestId: request.id, message: t('editor.structuredEditStale') }
              : current)
            return
          }
          if (request.kind !== 'replace-document') return
          setState((current) => {
            if (current.status !== 'ready' || !current.editRequests?.some((item) => item.id === request.id)) return current
            const next = consumeMarkdownEditRequest(current, request.id)
            return {
              ...next,
              markdown: currentMarkdown,
              conflict: {
                baseMarkdown: request.expectedMarkdown,
                cloudMarkdown: request.markdown,
                localMarkdown: currentMarkdown,
              },
              message: t('editor.externalUpdateConflict'),
            }
          })
        }}
        onPasteImages={(files, anchorId, finishAnchor) => {
          if (!saveDraftInFlightRef.current && !operationInFlightRef.current && !assetOperationsInFlightRef.current
            && !assetPanelRef.current?.isOperationBusy() && !state.committing && !state.publishingDirectly && !state.savingDraft) {
            const operation = assetPanelRef.current?.handleIncomingImageFiles(files, 'paste', undefined, anchorId)
            if (operation) void operation.then(finishAnchor, () => finishAnchor([]))
            else {
              finishAnchor([])
              setState((current) => current.status === 'ready' ? { ...current, message: t('editor.imagePasteBusy') } : current)
            }
          } else {
            finishAnchor([])
            setState((current) => current.status === 'ready' ? { ...current, message: t('editor.imagePasteBusy') } : current)
          }
        }}
            onCompositionStateChange={onCompositionStateChange}
        onSaveShortcut={saveAsDraft}
        onMermaidRenderErrorsChange={setMermaidRenderErrors}
        onMermaidValidationErrorsChange={setMermaidErrors}
        documentKey={state.post.post.relativeId}
        readOnly={Boolean(state.publishingDirectly || state.committing || state.changingId)}
      />
      <DirectPublishDialog
        open={Boolean(state.directPublishConfirmOpen)}
        submitting={Boolean(state.publishingDirectly)}
        title={state.post.post.title || state.post.post.relativeId}
        targetPath={state.post.post.path}
        message={state.message}
        onCancel={() => setState({ ...state, directPublishConfirmOpen: false })}
        onConfirm={publishDirectly}
      />
    </section>
    </ContentPresence>
  )
}

function DraftSavedOverlay({
  draft,
  onOpenDrafts,
  onContinueDraft,
  message,
}: {
  draft: DraftRecord
  onOpenDrafts: () => void
  onContinueDraft: () => void
  message?: string
}) {
  const styles = useSourceEditorStyles()
  const { t } = useTranslation()
  const { resolvedMode } = useAppTheme()
  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [])

  return createPortal(
    <FluentProvider theme={resolvedMode === 'dark' ? webDarkTheme : webLightTheme}>
      <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="draft-saved-title">
        <section className={styles.decisionPanel}>
          <div>
            <Title2 id="draft-saved-title">{t('posts.draftSavedTitle')}</Title2>
            <br/>
            <Body1>{t('posts.draftSavedDescription')}</Body1>
          </div>
          <Text>{t('posts.draftSavedId', { id: draft.relativeId })}</Text>
          {message ? <Text>{message}</Text> : null}
          <div className={styles.decisionActions}>
            <Button onClick={onOpenDrafts}>{t('posts.goToDrafts')}</Button>
            <Button appearance="primary" onClick={onContinueDraft}>{t('posts.continueDraft')}</Button>
          </div>
        </section>
      </div>
    </FluentProvider>,
    document.body,
  )
}

function DirectPublishDialog({
  open,
  submitting,
  title,
  targetPath,
  message,
  onCancel,
  onConfirm,
}: {
  open: boolean
  submitting: boolean
  title: string
  targetPath: string
  message?: string
  onCancel: () => void
  onConfirm: () => void
}) {
  const styles = useSourceEditorStyles()
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={(_, data) => !submitting && !data.open && onCancel()}>
      <DialogSurface className={styles.directPublishSurface}>
        <DialogBody>
          <DialogTitle>{t('posts.directPublishTitle')}</DialogTitle>
          <DialogContent className={styles.directPublishContent}>
            <Text weight="semibold">{title}</Text>
            <Text block>{targetPath}</Text>
            <Text>{t('posts.directPublishDescription')}</Text>
            {submitting ? <Text role="status">{t('posts.directPublishing')}</Text> : message ? <Text role="alert">{message}</Text> : null}
          </DialogContent>
          <DialogActions>
            <Button onClick={onCancel} disabled={submitting}>{t('actions.cancel')}</Button>
            <Button appearance="primary" icon={<PendingIcon pending={submitting}><RocketRegular /></PendingIcon>} onClick={onConfirm} disabled={submitting}>
              {t('posts.confirmDirectPublish')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}

function DeletePostDialog({ onConfirm, open, onOpenChange, disabled }: { onConfirm: () => void; open: boolean; onOpenChange: (open: boolean) => void; disabled?: boolean }) {
  const styles = useSourceEditorStyles()
  const { t } = useTranslation()
  return (
    <>
      <Button appearance="subtle" icon={<DeleteRegular />} disabled={disabled} onClick={() => onOpenChange(true)}>{t('posts.deletePost')}</Button>
      <Dialog open={open} modalType="modal" onOpenChange={(_, data) => !disabled && onOpenChange(data.open)}>
        <DialogSurface className={styles.confirmSurface}>
          <DialogBody>
            <DialogTitle>{t('posts.confirmDeleteTitle')}</DialogTitle>
            <DialogContent>{t('posts.confirmDeleteDescription')}</DialogContent>
            <DialogActions>
              <Button onClick={() => onOpenChange(false)} disabled={disabled}>{t('actions.cancel')}</Button>
              <Button appearance="primary" className={styles.dangerPrimaryButton} icon={<DeleteRegular />} disabled={disabled} onClick={() => { onOpenChange(false); onConfirm() }}>{t('actions.delete')}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  )
}

function SourceIdDebugPanel({ sourceRelativeId, currentRelativeId }: { sourceRelativeId: string; currentRelativeId: string }) {
  const styles = useSourceEditorStyles()
  return (
    <section className={styles.statusPanel}>
      <Text weight="semibold">ID mapping debug</Text>
      <Text>sourceRelativeId: {sourceRelativeId}</Text>
      <Text>currentRelativeId: {currentRelativeId}</Text>
      <Text>request: /posts/rename</Text>
      <Text>source action: source post and source assets moved to currentRelativeId paths</Text>
    </section>
  )
}

function ChangeIdDialog({
  open,
  onOpenChange,
  currentRelativeId,
  markdown,
  expectedSha,
  disabled,
  onStart,
  onDone,
  onError,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRelativeId: string
  markdown: string
  expectedSha?: string
  disabled?: boolean
  onStart: () => boolean
  onDone: (relativeId: string, markdown: string, commitSha: string) => void
  onError: (error: unknown) => void
}) {
  const styles = useSourceEditorStyles()
  const { t } = useTranslation()
  const [value, setValue] = useState(currentRelativeId)
  const [busy, setBusy] = useState(false)
  const submit = () => {
    if (disabled || busy || !onStart()) return
    setBusy(true)
    void sendJson<{ commitSha: string; relativeId: string; markdown: string }>('/posts/rename', 'POST', {
      relativeId: currentRelativeId,
      newRelativeId: value,
      markdown,
      expectedSha,
    })
      .then((response) => {
        onOpenChange(false)
        onDone(response.relativeId, response.markdown, response.commitSha)
      })
      .catch(onError)
      .finally(() => setBusy(false))
  }
  return (
    <>
      <Button onClick={() => onOpenChange(true)} disabled={disabled || busy}>{t('posts.changeId')}</Button>
      <Dialog open={open} onOpenChange={(_, data) => !busy && onOpenChange(data.open)}>
        <DialogSurface className={styles.changeIdSurface}>
          <DialogBody>
            <DialogTitle>{t('posts.changeId')}</DialogTitle>
            <DialogContent className={styles.changeIdContent}>
              <Text>{t('posts.confirmChangeId')}</Text>
              <Field label={t('posts.newRelativeId')}>
                <Input value={value} onChange={(_, data) => setValue(data.value)} />
              </Field>
              <Text size={200}>{t('posts.changeIdDescription')}</Text>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => onOpenChange(false)} disabled={busy}>{t('actions.cancel')}</Button>
              <Button appearance="primary" onClick={submit} disabled={disabled || busy || !value.trim() || value.trim() === currentRelativeId}>
                {busy ? t('actions.submitting') : t('actions.confirm')}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  )
}
