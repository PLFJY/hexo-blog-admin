import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Text, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { DeleteRegular, RocketRegular, SaveRegular } from '@fluentui/react-icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { useAdminBackground } from '../app/AdminBackgroundContext'
import { ArticleMarkdownWorkspace } from '../components/ArticleMarkdownWorkspace'
import { DocumentCommandBar } from '../components/DocumentCommandBar'
import type { MarkdownEditRequest } from '../components/MarkdownEditor'
import { appendMarkdownEditRequest, consumeMarkdownEditRequest, createMarkdownEditRequestId } from '../lib/markdownEditRequest'
import { getEditorDocumentStatus } from '../lib/editorDocumentStatus'
import { EditorConflictResolverDialog } from '../components/EditorConflictResolverDialog'
import { ErrorState } from '../components/ErrorState'
import { LoadingState } from '../components/LoadingState'
import type { MermaidRenderError } from '../components/MarkdownPreview'
import { MarkdownAssetPanel } from '../components/MarkdownAssetPanel'
import type { MarkdownAssetPanelHandle } from '../components/MarkdownAssetPanel'
import { decideDraftMetadataRecovery, decideEditorConflict, sameDraftMetadata } from '../lib/editorConflict'
import { deleteEditorSnapshot, readEditorSnapshot, writeEditorSnapshot, type DraftSnapshotMetadata } from '../lib/editorSnapshot'
import { getCachedAdminIndex, setCachedAdminIndex } from '../lib/indexCache'
import { getJson, sendJson } from '../lib/apiClient'
import { resolveMarkdownResourceUrl } from '../lib/markdownResource'
import { useEditorSnapshotPersistence } from '../lib/useEditorSnapshotPersistence'
import { createTemporaryDraftSessionId, watchTemporaryDraftSession } from '../lib/draftSessionIdentity'
import { validateMermaidMarkdown } from '../lib/mermaidValidation'
import type { PublicConfigResponse } from '../shared/apiTypes'
import type { DraftAsset, DraftAssetListResponse } from '../shared/assetTypes'
import type { DraftListResponse, DraftRecord, PublishDraftResponse } from '../shared/draftTypes'
import { applyMarkdownTextReplacements, createMarkdownAssetReplacements, removeMarkdownImageReferences } from '../shared/markdownAssets'
import type { PostAsset, PostAssetIndexResponse, PostTreeResponse } from '../shared/postTypes'
import { buildPostAssetPaths } from '../features/posts/postPathUtils'
import { isValidRelativeId, normalizeRelativeId } from '../features/posts/relativeId'
import { usePageStyles } from './pageStyles'

const useStyles = makeStyles({
  statusPanel: {
    display: 'grid',
    gap: tokens.spacingVerticalS,
    padding: `${tokens.spacingVerticalM} ${tokens.spacingHorizontalL}`,
    borderTop: `1px solid ${tokens.colorBrandStroke1}`,
    borderRight: `1px solid ${tokens.colorBrandStroke1}`,
    borderBottom: `1px solid ${tokens.colorBrandStroke1}`,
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
  statusPanelSuccess: {
    borderTopColor: tokens.colorPaletteGreenBorder2,
    borderRightColor: tokens.colorPaletteGreenBorder2,
    borderBottomColor: tokens.colorPaletteGreenBorder2,
    borderLeftColor: tokens.colorPaletteGreenBorder2,
    borderLeftWidth: '4px',
    borderLeftStyle: 'solid',
    backgroundColor: tokens.colorPaletteGreenBackground1,
  },
  statusPanelError: {
    borderTopColor: tokens.colorPaletteRedBorder2,
    borderRightColor: tokens.colorPaletteRedBorder2,
    borderBottomColor: tokens.colorPaletteRedBorder2,
    borderLeftColor: tokens.colorPaletteRedBorder2,
    borderLeftWidth: '4px',
    borderLeftStyle: 'solid',
    backgroundColor: tokens.colorPaletteRedBackground1,
  },
  statusPanelHeader: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: tokens.spacingHorizontalS,
    alignItems: 'center',
  },
  statusMeta: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: tokens.spacingHorizontalM,
    alignItems: 'center',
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
  confirmSurface: {
    display: 'grid',
    gap: tokens.spacingVerticalM,
    maxWidth: '280px',
  },
  confirmActions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: tokens.spacingHorizontalS,
  },
})

const emptyDraft = (): DraftRecord => ({
  id: '',
  relativeId: '',
  sourceRelativeId: undefined,
  title: '',
  markdown: `---\ntitle: \ndate: ${new Date().toISOString()}\ntags:\n---\n\n`,
  updatedAt: new Date().toISOString(),
})

const draftSnapshotScope = (draftId: string, sessionId: string) => draftId ? `draft:${draftId}` : `draft:new:${sessionId}`
const draftDocumentKey = (draftId: string, sessionId: string) => draftId ? `draft:${draftId}` : `draft:new:${sessionId}`

function migrateDraftSnapshotAfterIdAssignment(
  fromScope: string,
  toScope: string,
  snapshotRef: { current: Parameters<typeof writeEditorSnapshot>[0] | null },
) {
  const current = snapshotRef.current
  if (!current || current.scope !== fromScope) return true
  const migrated = { ...current, scope: toScope }
  if (!writeEditorSnapshot(migrated)) return false
  deleteEditorSnapshot(fromScope)
  snapshotRef.current = migrated
  return true
}


function draftSnapshotMetadata(draft: DraftRecord): DraftSnapshotMetadata {
  return {
    relativeId: draft.relativeId,
    sourceRelativeId: draft.sourceRelativeId,
    title: draft.title,
  }
}

async function fetchSourceAssets(relativeId: string, postIndex: PostTreeResponse): Promise<PostAsset[]> {
  const normalized = normalizeRelativeId(relativeId)
  if (!normalized || !postIndex.posts.some((post) => post.relativeId === normalized)) return []
  return await getJson<PostAssetIndexResponse>(`/posts/assets?relativeId=${encodeURIComponent(normalized)}`)
    .then((response) => response.assets)
    .catch(() => [])
}

function mapSourceAssetsToCurrentRelativeId(
  sourceAssets: PostAsset[],
  sourceRelativeId: string | undefined,
  currentRelativeId: string,
  sharedAssetDir?: string,
): PostAsset[] {
  const normalizedSource = sourceRelativeId ? normalizeRelativeId(sourceRelativeId) : ''
  const normalizedCurrent = normalizeRelativeId(currentRelativeId)
  // Shared asset dirs (e.g. source/imgs/posts) do not depend on the post path.
  if (sharedAssetDir) return sourceAssets
  if (!normalizedSource || normalizedSource === normalizedCurrent) return sourceAssets
  return sourceAssets.map((asset) => ({
    ...asset,
    postRelativeId: normalizedSource,
    markdownPath: buildPostAssetPaths({ postsDir: '', relativeId: normalizedCurrent, filename: asset.filename }).markdownPath,
  }))
}

async function fetchDraftAssets(draftId: string, relativeId: string): Promise<DraftAsset[]> {
  if (!draftId) return []
  const response = await getJson<DraftAssetListResponse>(`/assets?draftId=${encodeURIComponent(draftId)}&relativeId=${encodeURIComponent(relativeId)}`)
  return response.manifest.assets
}

type State =
  | { status: 'loading' }
  | {
      status: 'ready'
      draft: DraftRecord
      drafts: DraftRecord[]
      assets: DraftAsset[]
      sourceAssets: PostAsset[]
      publicConfig?: PublicConfigResponse
      postRelativeIds: string[]
      editRequests?: MarkdownEditRequest[]
      assetObjectUrls: Record<string, string>
      message?: string
      saving?: boolean
      committing?: boolean
      publishing?: boolean
      deleting?: boolean
      assetOperationsInFlight?: boolean
      baseMarkdown: string
      baseDraftMetadata: DraftSnapshotMetadata
      baseRelativeId: string
      baseUpdatedAt?: string
      snapshotDisabled?: boolean
      conflict?: {
        legacy?: boolean
        cloudMarkdown: string
        localMarkdown: string
        baseMarkdown?: string
        cloudDraftMetadata: DraftSnapshotMetadata
        localDraftMetadata: DraftSnapshotMetadata
        draftMetadataConflict?: boolean
      }
    }
  | { status: 'error'; message: string }

export function DraftEditorPage() {
  const styles = usePageStyles()
  const localStyles = useStyles()
  const { t } = useTranslation()
  const { assetPublicUrlDebug } = useAdminBackground()
  const location = useLocation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const startNewDraft = Boolean((location.state as { newDraftSession?: unknown } | null)?.newDraftSession)
  const [temporaryDraftSessionId, setTemporaryDraftSessionId] = useState(() => createTemporaryDraftSessionId(startNewDraft))
  const [temporarySessionReady, setTemporarySessionReady] = useState(false)
  const allowLegacySnapshotRecoveryRef = useRef(!startNewDraft)
  const draftId = params.get('draftId') ?? ''
  const activeDraftIdRef = useRef(draftId)
  activeDraftIdRef.current = draftId
  const renamedFrom = params.get('renamedFrom') ?? ''
  const [state, setState] = useState<State>({ status: 'loading' })
  const [deleteConfirmationOpen, setDeleteConfirmationOpen] = useState(false)
  const draftRef = useRef<DraftRecord | null>(null)
  const [mermaidErrors, setMermaidErrors] = useState<MermaidRenderError[]>([])
  const [mermaidRenderErrors, setMermaidRenderErrors] = useState<MermaidRenderError[]>([])
  const markdownRef = useRef('')
  const pollTimer = useRef<number | undefined>(undefined)
  const assetPanelRef = useRef<MarkdownAssetPanelHandle>(null)
  const retainedDraftIdRef = useRef('')
  const editorDocumentKeyRef = useRef('')
  const saveInFlightRef = useRef(false)
  const operationInFlightRef = useRef(false)
  const assetOperationsInFlightRef = useRef(false)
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
  const recoveryFailureMessage = t('conflict.recoverySaveFailed')
  draftRef.current = state.status === 'ready' ? state.draft : null
  const showRecoverySaveFailure = useCallback(() => {
    setState((current) => current.status === 'ready' && current.message !== recoveryFailureMessage
      ? { ...current, message: recoveryFailureMessage }
      : current)
  }, [recoveryFailureMessage])
  const reportAssetOperationBusy = useCallback((busy: boolean) => {
    assetOperationsInFlightRef.current = busy
    setState((current) => current.status === 'ready' && current.assetOperationsInFlight !== busy
      ? { ...current, assetOperationsInFlight: busy }
      : current)
  }, [])
  const recoverySnapshotRef = useRef<Parameters<typeof writeEditorSnapshot>[0] | null>(null)
  markdownRef.current = state.status === 'ready' ? state.draft.markdown : ''
  const recoverySnapshot: Parameters<typeof writeEditorSnapshot>[0] | null = state.status === 'ready' && !state.snapshotDisabled && !state.conflict
    ? {
        scope: draftSnapshotScope(state.draft.id, temporaryDraftSessionId),
        source: 'draft',
        markdown: state.draft.markdown,
        baseMarkdown: state.baseMarkdown,
        baseUpdatedAt: state.baseUpdatedAt,
        draftMetadata: draftSnapshotMetadata(state.draft),
        baseDraftMetadata: state.baseDraftMetadata,
      }
    : null
  const activeSnapshotScope = state.status === 'ready'
    ? draftSnapshotScope(state.draft.id, temporaryDraftSessionId)
    : draftSnapshotScope(draftId, temporaryDraftSessionId)
  const { status: recoveryStatus } = useEditorSnapshotPersistence(recoverySnapshotRef, recoverySnapshot, showRecoverySaveFailure, activeSnapshotScope)

  useEffect(() => {
    if (draftId) {
      setTemporarySessionReady(true)
      return undefined
    }
    setTemporarySessionReady(false)
    return watchTemporaryDraftSession(temporaryDraftSessionId, (duplicate) => {
      if (duplicate) {
        setTemporaryDraftSessionId(createTemporaryDraftSessionId(true))
        return
      }
      setTemporarySessionReady(true)
    })
  }, [draftId, temporaryDraftSessionId])

  useEffect(() => {
    if (!temporarySessionReady) return undefined
    if (draftId && retainedDraftIdRef.current === draftId) {
      retainedDraftIdRef.current = ''
      return
    }
    let disposed = false
    queueMicrotask(() => {
      if (disposed) return

      setState({ status: 'loading' })
      const draftRequest = draftId ? getJson<DraftRecord>(`/drafts/${encodeURIComponent(draftId)}`) : Promise.resolve(emptyDraft())
      const cachedPostIndex = getCachedAdminIndex()
      const postIndexRequest = cachedPostIndex
        ? Promise.resolve(cachedPostIndex)
        : getJson<PostTreeResponse>('/posts/tree')
          .then((index) => {
            setCachedAdminIndex(index)
            return index
          })
          .catch(() => ({ posts: [], tree: [] }))

      void Promise.all([
        draftRequest,
        getJson<DraftListResponse>('/drafts'),
        getJson<PublicConfigResponse>('/config/public'),
        postIndexRequest,
      ])
        .then(async ([draft, draftList, publicConfig, postIndex]) => {
          if (disposed) return
          const snapshotScope = draftSnapshotScope(draft.id, temporaryDraftSessionId)
          let snapshot = readEditorSnapshot(snapshotScope)
          if (!draft.id && snapshot.kind === 'none' && allowLegacySnapshotRecoveryRef.current) {
            const legacyScope = readEditorSnapshot('draft:new')
            if (legacyScope.kind === 'v2' && legacyScope.snapshot.source === 'draft') {
              if (writeEditorSnapshot({ ...legacyScope.snapshot, scope: snapshotScope })) {
                deleteEditorSnapshot('draft:new')
                snapshot = readEditorSnapshot(snapshotScope)
              }
            } else if (legacyScope.kind === 'legacy') {
              if (writeEditorSnapshot({
                scope: snapshotScope,
                source: 'draft',
                markdown: legacyScope.snapshot.markdown,
                baseMarkdown: draft.markdown,
                draftMetadata: draftSnapshotMetadata(draft),
                baseDraftMetadata: draftSnapshotMetadata(draft),
              })) deleteEditorSnapshot('draft:new')
              snapshot = legacyScope
            }
          }
          let nextDraft = draft
          let message: string | undefined
          let baseMarkdown = draft.markdown
          const baseDraftMetadata = draftSnapshotMetadata(draft)
          let conflict: Extract<State, { status: 'ready' }>['conflict']
          const localDraftMetadata = snapshot.kind === 'v2' && snapshot.snapshot.source === 'draft'
            ? snapshot.snapshot.draftMetadata
            : undefined
          const snapshotBaseDraftMetadata = snapshot.kind === 'v2' && snapshot.snapshot.source === 'draft'
            ? snapshot.snapshot.baseDraftMetadata
            : undefined
          const metadataDecision = decideDraftMetadataRecovery({
            cloud: baseDraftMetadata,
            local: localDraftMetadata,
            base: snapshotBaseDraftMetadata,
          })
          const restoreLocalMetadata = metadataDecision.kind === 'use-local'
          const metadataConflict = metadataDecision.kind === 'conflict'
          if (!draft.id && snapshot.kind === 'v2' && snapshot.snapshot.source === 'draft') {
            nextDraft = { ...draft, ...localDraftMetadata, markdown: snapshot.snapshot.markdown }
            baseMarkdown = snapshot.snapshot.baseMarkdown
            message = t('conflict.safeLocalRestored')
          } else {
            const decision = decideEditorConflict({ cloudMarkdown: draft.markdown, snapshot })
            if (metadataConflict || decision.kind === 'legacy-snapshot' || decision.kind === 'conflict') {
              const localMarkdown = decision.kind === 'legacy-snapshot' || decision.kind === 'conflict'
                ? decision.localMarkdown
                : snapshot.kind === 'v2' ? snapshot.snapshot.markdown : draft.markdown
              conflict = {
                legacy: decision.kind === 'legacy-snapshot',
                cloudMarkdown: draft.markdown,
                localMarkdown,
                cloudDraftMetadata: baseDraftMetadata,
                localDraftMetadata: metadataConflict ? metadataDecision.local : localDraftMetadata ?? baseDraftMetadata,
                draftMetadataConflict: metadataConflict,
              }
              message = decision.kind === 'legacy-snapshot'
                ? t('conflict.legacySnapshotDescription')
                : t('conflict.conflictDetected')
            } else if (decision.kind === 'use-cloud') {
              if (restoreLocalMetadata && localDraftMetadata) {
                nextDraft = { ...draft, ...localDraftMetadata }
                message = t('conflict.safeLocalRestored')
              } else {
                deleteEditorSnapshot(snapshotScope)
                if (decision.reason === 'local-behind-cloud') message = t('conflict.localBehindCloud')
              }
            } else if (decision.kind === 'use-local') {
              nextDraft = { ...draft, ...(restoreLocalMetadata ? localDraftMetadata : undefined), markdown: decision.localMarkdown }
              message = t('conflict.safeLocalRestored')
            } else {
              conflict = { legacy: true, cloudMarkdown: draft.markdown, localMarkdown: draft.markdown, cloudDraftMetadata: baseDraftMetadata, localDraftMetadata: baseDraftMetadata }
              message = t('conflict.legacySnapshotDescription')
            }
          }
          const assets = await fetchDraftAssets(nextDraft.id, nextDraft.relativeId)
          const sourceAssetRelativeId = nextDraft.sourceRelativeId || nextDraft.relativeId
          const sourceAssets = mapSourceAssetsToCurrentRelativeId(
            await fetchSourceAssets(sourceAssetRelativeId, postIndex),
            nextDraft.sourceRelativeId,
            nextDraft.relativeId,
            publicConfig.POST_ASSET_DIR,
          )
          if (disposed) return
          setState({
            status: 'ready',
            draft: nextDraft,
            drafts: draftList.drafts,
            assets,
            sourceAssets,
            publicConfig,
            postRelativeIds: postIndex.posts.map((post) => post.relativeId),
            assetObjectUrls: {},
            message,
            baseMarkdown,
            baseDraftMetadata,
            baseRelativeId: renamedFrom || draft.relativeId,
            baseUpdatedAt: draft.updatedAt,
            conflict,
          })
          editorDocumentKeyRef.current = draftDocumentKey(draft.id, temporaryDraftSessionId)
          if (cachedPostIndex) {
            void getJson<PostTreeResponse>('/posts/tree')
              .then(async (freshIndex) => {
                if (disposed) return
                setCachedAdminIndex(freshIndex)
                const sourceAssetRelativeId = nextDraft.sourceRelativeId || nextDraft.relativeId
                const freshSourceAssets = mapSourceAssetsToCurrentRelativeId(
                  await fetchSourceAssets(sourceAssetRelativeId, freshIndex),
                  nextDraft.sourceRelativeId,
                  nextDraft.relativeId,
                  publicConfig.POST_ASSET_DIR,
                )
                if (disposed) return
                setState((current) =>
                  current.status === 'ready'
                    ? {
                        ...current,
                        sourceAssets: current.draft.relativeId === nextDraft.relativeId ? freshSourceAssets : current.sourceAssets,
                        postRelativeIds: freshIndex.posts.map((post) => post.relativeId),
                      }
                    : current,
                )
              })
              .catch(() => undefined)
          }
        })
        .catch((error: unknown) => {
          if (!disposed) setState({ status: 'error', message: error instanceof Error ? error.message : 'Unknown error' })
        })
    })

    return () => {
      disposed = true
      window.clearTimeout(pollTimer.current)
    }
  }, [draftId, renamedFrom, temporaryDraftSessionId, temporarySessionReady])

  const resolveResourceUrl = useMemo(() => {
    if (state.status !== 'ready') return undefined
    return (src: string) =>
      resolveMarkdownResourceUrl({
        src,
        relativeId: state.draft.relativeId,
        publicConfig: state.publicConfig,
        assets: state.assets,
        sourceAssets: state.sourceAssets,
        assetObjectUrls: state.assetObjectUrls,
        debugPublicUrl: assetPublicUrlDebug,
      })
  }, [
    assetPublicUrlDebug,
    state.status === 'ready' ? state.draft.relativeId : '',
    state.status === 'ready' ? state.publicConfig : undefined,
    state.status === 'ready' ? state.assets : undefined,
    state.status === 'ready' ? state.sourceAssets : undefined,
    state.status === 'ready' ? state.assetObjectUrls : undefined,
  ])

  if (state.status === 'loading') return <LoadingState />
  if (state.status === 'error') return <ErrorState message={state.message} onRetry={() => window.location.reload()} />

  const updateDraft = (patch: Partial<DraftRecord>) =>
    setState((current) => (current.status === 'ready' && !current.committing && !current.publishing && !current.deleting ? { ...current, draft: { ...current.draft, ...patch }, message: undefined } : current))
  const updateAssets = (assets: DraftAsset[]) =>
    setState((current) => {
      if (current.status !== 'ready' || current.committing || current.publishing || current.deleting) return current
      const draftId = current.draft.id || assets.find((asset) => asset.draftId)?.draftId || ''
      return { ...current, draft: draftId ? { ...current.draft, id: draftId } : current.draft, assets, message: undefined }
    })
  const normalizedRelativeId = normalizeRelativeId(state.draft.relativeId)
  const duplicateDraft = state.drafts.some((draft) => draft.id !== state.draft.id && draft.relativeId === normalizedRelativeId)
  const duplicatePost = state.postRelativeIds.includes(normalizedRelativeId) && state.draft.sourceRelativeId !== normalizedRelativeId
  const relativeIdValidationMessage = !isValidRelativeId(state.draft.relativeId)
    ? t('drafts.relativeIdRequired')
    : duplicateDraft
      ? t('drafts.relativeIdDuplicateDraft')
      : duplicatePost
        ? t('drafts.relativeIdDuplicatePost')
        : undefined
  const canSaveDraft = !relativeIdValidationMessage
  const draftMetadataIsSynced = sameDraftMetadata(draftSnapshotMetadata(state.draft), state.baseDraftMetadata)
  const draftContentIsSynced = state.draft.markdown === state.baseMarkdown && draftMetadataIsSynced
  const documentStatus = relativeIdValidationMessage
    ? t('drafts.relativeIdSaveGuidance')
    : !state.draft.id && draftContentIsSynced
    ? t('drafts.localCloudDraftNote')
    : getEditorDocumentStatus({
        hasConflict: Boolean(state.conflict),
        busy: state.saving ? t('actions.saving') : state.committing || state.publishing ? t('actions.submitting') : undefined,
        cloudSaved: Boolean(state.draft.id) && draftContentIsSynced,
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
  const insertMarkdown = (text: string, anchorId?: string) => {
    if (state.status !== 'ready' || state.committing || state.publishing || state.deleting) return undefined
    const id = createMarkdownEditRequestId()
    setState((current) => current.status === 'ready' && !current.committing && !current.publishing && !current.deleting
      ? appendMarkdownEditRequest(current, { id, documentKey: editorDocumentKeyRef.current || draftDocumentKey(current.draft.id, temporaryDraftSessionId), kind: 'insert', text, anchorId })
      : current)
    return id
  }
  const replaceMarkdownPath = (oldPath: string, newPath: string, oldFilename?: string, newFilename?: string) => {
    if (operationInFlightRef.current || state.committing || state.publishing || state.deleting) return
    const replacements = createMarkdownAssetReplacements(oldPath, newPath, oldFilename, newFilename)
    setState((current) =>
      current.status === 'ready'
        ? {
            ...current,
            draft: { ...current.draft, markdown: applyMarkdownTextReplacements(current.draft.markdown, replacements) },
            message: undefined,
            editRequests: [...(current.editRequests ?? []), { id: createMarkdownEditRequestId(), documentKey: editorDocumentKeyRef.current || draftDocumentKey(current.draft.id, temporaryDraftSessionId), kind: 'replace-all', replacements }],
          }
        : current,
    )
  }
  const deleteSourceAssetFromDraft = (asset: PostAsset) => {
    if (blockOperationDuringComposition()) return
    if (operationInFlightRef.current || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || saveInFlightRef.current || state.status !== 'ready' || state.committing || state.publishing || state.deleting) return
    operationInFlightRef.current = true
    const operationDocumentKey = editorDocumentKeyRef.current
    const operationDraft = state.draft
    const operationBaseDraftMetadata = state.baseDraftMetadata
    const operationScope = draftSnapshotScope(operationDraft.id, temporaryDraftSessionId)
    const nextMarkdown = removeMarkdownImageReferences(state.draft.markdown, asset.markdownPath)
    setState((current) => current.status === 'ready' && current.draft.id === operationDraft.id
      ? { ...current, saving: true, committing: true, message: t('assets.submittingDelete') }
      : current)
    void sendJson<{ commitSha: string; markdown: string }>('/posts/asset/delete', 'POST', {
      relativeId: asset.postRelativeId || operationDraft.sourceRelativeId || operationDraft.relativeId,
      repoPath: asset.repoPath,
      markdownPath: asset.markdownPath,
    })
      .then(async (response) => {
        const savedDraft = operationDraft.id
          ? await sendJson<DraftRecord>(`/drafts/${encodeURIComponent(operationDraft.id)}`, 'PUT', {
              ...operationDraft,
              markdown: nextMarkdown,
            })
          : { ...operationDraft, markdown: nextMarkdown }
        const baseDraftMetadata = savedDraft.id ? draftSnapshotMetadata(savedDraft) : operationBaseDraftMetadata
        const snapshot = {
          scope: operationScope,
          source: 'draft' as const,
          markdown: savedDraft.markdown,
          baseMarkdown: operationDraft.id ? savedDraft.markdown : state.baseMarkdown,
          baseUpdatedAt: operationDraft.id ? savedDraft.updatedAt : state.baseUpdatedAt,
          draftMetadata: draftSnapshotMetadata(savedDraft),
          baseDraftMetadata,
        }
        let recoveryStored = true
        if (savedDraft.id) deleteEditorSnapshot(operationScope)
        else recoveryStored = writeEditorSnapshot(snapshot)
        if (!recoveryStored) showRecoverySaveFailure()
        setState((current) => current.status === 'ready' && editorDocumentKeyRef.current === operationDocumentKey && current.draft.id === operationDraft.id
          ? {
              ...current,
              draft: savedDraft,
              sourceAssets: current.sourceAssets.filter((item) => item.repoPath !== asset.repoPath),
              saving: false,
              committing: false,
              message: recoveryStored ? t('assets.deleteCommitSuccess', { commitSha: response.commitSha }) : recoveryFailureMessage,
              baseMarkdown: operationDraft.id ? savedDraft.markdown : current.baseMarkdown,
              baseDraftMetadata,
              baseUpdatedAt: operationDraft.id ? savedDraft.updatedAt : current.baseUpdatedAt,
            }
          : current)
      })
      .catch((error: unknown) => setState((current) => current.status === 'ready' && editorDocumentKeyRef.current === operationDocumentKey && current.draft.id === operationDraft.id
        ? { ...current, saving: false, committing: false, message: error instanceof Error ? error.message : 'Unknown error' }
        : current))
      .finally(() => { operationInFlightRef.current = false })
  }
  const save = () => {
    if (blockOperationDuringComposition()) return
    if (state.editRequests?.length || saveInFlightRef.current || operationInFlightRef.current || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || state.status !== 'ready' || state.committing || state.publishing || state.deleting) return
    if (!canSaveDraft) {
      setState({ ...state, message: t('drafts.relativeIdRequired') })
      return
    }
    const method = state.draft.id ? 'PUT' : 'POST'
    const path = state.draft.id ? `/drafts/${encodeURIComponent(state.draft.id)}` : '/drafts'
    const previousSnapshotScope = draftSnapshotScope(state.draft.id, temporaryDraftSessionId)
    const documentKey = editorDocumentKeyRef.current
    const submittedMarkdown = markdownRef.current
    const submittedDraftMetadata = draftSnapshotMetadata(state.draft)
    const previousRelativeId = state.baseRelativeId || state.draft.relativeId
    saveInFlightRef.current = true
    setState((current) => current.status === 'ready' ? { ...current, saving: true } : current)
    void sendJson<DraftRecord>(path, method, { ...state.draft, markdown: submittedMarkdown, relativeId: normalizedRelativeId })
      .then(async (draft) => {
        const assets = await fetchDraftAssets(draft.id, draft.relativeId)
        saveInFlightRef.current = false
        if (editorDocumentKeyRef.current !== documentKey) return
        const latestMarkdown = markdownRef.current
        const latestDraftMetadata = draftSnapshotMetadata(draftRef.current ?? state.draft)
        const baseDraftMetadata = draftSnapshotMetadata(draft)
        const recoveredMarkdown = latestMarkdown === submittedMarkdown ? draft.markdown : latestMarkdown
        const recoveredDraftMetadata = sameDraftMetadata(latestDraftMetadata, submittedDraftMetadata)
          ? baseDraftMetadata
          : latestDraftMetadata
        const hasUnsavedChanges = recoveredMarkdown !== draft.markdown || !sameDraftMetadata(recoveredDraftMetadata, baseDraftMetadata)
        let recoveryStored = true
        if (!hasUnsavedChanges) {
          deleteEditorSnapshot(previousSnapshotScope)
          deleteEditorSnapshot(`draft:${draft.id}`)
        } else {
          recoveryStored = writeEditorSnapshot({
            scope: `draft:${draft.id}`,
            source: 'draft',
            markdown: recoveredMarkdown,
            baseMarkdown: draft.markdown,
            baseUpdatedAt: draft.updatedAt,
            draftMetadata: recoveredDraftMetadata,
            baseDraftMetadata,
          })
          if (recoveryStored && previousSnapshotScope !== `draft:${draft.id}`) deleteEditorSnapshot(previousSnapshotScope)
        }
        recoverySnapshotRef.current = {
          scope: `draft:${draft.id}`,
          source: 'draft',
          markdown: recoveredMarkdown,
          baseMarkdown: draft.markdown,
          baseUpdatedAt: draft.updatedAt,
          draftMetadata: recoveredDraftMetadata,
          baseDraftMetadata,
        }
        setState((current) => {
          if (current.status !== 'ready' || editorDocumentKeyRef.current !== documentKey) return current
          const hasNewerMarkdown = current.draft.markdown !== submittedMarkdown
          const currentDraftMetadata = draftSnapshotMetadata(current.draft)
          const hasNewerDraftMetadata = !sameDraftMetadata(currentDraftMetadata, submittedDraftMetadata)
          const hasServerMarkdownUpdate = !hasNewerMarkdown && draft.markdown !== submittedMarkdown
          const nextDraft = { ...draft, ...(hasNewerDraftMetadata ? currentDraftMetadata : undefined), markdown: hasNewerMarkdown ? current.draft.markdown : draft.markdown }
          const nextState = {
            ...current,
            draft: nextDraft,
            saving: false,
            message: recoveryStored ? t('drafts.saved') : recoveryFailureMessage,
            assets,
            baseMarkdown: draft.markdown,
            baseDraftMetadata,
            baseRelativeId: draft.relativeId,
            baseUpdatedAt: draft.updatedAt,
          }
          return hasServerMarkdownUpdate
            ? appendMarkdownEditRequest(nextState, {
                id: createMarkdownEditRequestId(),
                documentKey,
                kind: 'replace-document',
                markdown: draft.markdown,
                expectedMarkdown: submittedMarkdown,
                source: 'server-response',
              })
            : nextState
        })
        if (draftId !== draft.id) {
          const mappingParam = previousRelativeId && previousRelativeId !== draft.relativeId ? `&renamedFrom=${encodeURIComponent(previousRelativeId)}` : ''
          retainedDraftIdRef.current = draft.id
          navigate(`/drafts/edit?draftId=${encodeURIComponent(draft.id)}${mappingParam}`, { replace: true })
        }
      })
      .catch((error: unknown) => {
        saveInFlightRef.current = false
        if (editorDocumentKeyRef.current !== documentKey) return
        setState((current) => current.status === 'ready'
          ? { ...current, saving: false, message: error instanceof Error ? error.message : 'Unknown error' }
          : current)
      })
  }

  const remove = () => {
    if (blockOperationDuringComposition()) return
    if (!state.draft.id || operationInFlightRef.current || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || saveInFlightRef.current || state.saving || state.committing || state.publishing || state.deleting) return
    operationInFlightRef.current = true
    const operationDraftId = state.draft.id
    const operationDocumentKey = editorDocumentKeyRef.current
    setState((current) => current.status === 'ready' && current.draft.id === operationDraftId ? { ...current, deleting: true } : current)
    void sendJson<{ deleted: boolean }>(`/drafts/${encodeURIComponent(operationDraftId)}`, 'DELETE')
      .then(() => {
        deleteEditorSnapshot(`draft:${operationDraftId}`)
        if (activeDraftIdRef.current === operationDraftId && editorDocumentKeyRef.current === operationDocumentKey) navigate('/drafts')
      })
      .catch((error: unknown) => setState((current) => current.status === 'ready' && current.draft.id === operationDraftId
        ? { ...current, deleting: false, message: error instanceof Error ? error.message : 'Unknown error' }
        : current))
      .finally(() => { operationInFlightRef.current = false })
  }

  const publish = async () => {
    if (blockOperationDuringComposition()) return
    if (state.editRequests?.length || !state.draft.id || !canSaveDraft || operationInFlightRef.current || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || saveInFlightRef.current || state.saving || state.committing || state.publishing || state.deleting) return
    operationInFlightRef.current = true
    const operationDraftId = state.draft.id
    const operationDocumentKey = editorDocumentKeyRef.current
    const operationRouteDraftId = draftId
    const submittedDraft = state.draft
    const submittedDraftMetadata = draftSnapshotMetadata(state.draft)
    const submittedRelativeId = normalizedRelativeId
    setState((current) => current.status === 'ready' && current.draft.id === operationDraftId ? { ...current, saving: true, publishing: true } : current)
    try {
      const draft = await sendJson<DraftRecord>(`/drafts/${encodeURIComponent(operationDraftId)}`, 'PUT', {
        ...submittedDraft,
        relativeId: submittedRelativeId,
      })
      if (activeDraftIdRef.current !== operationRouteDraftId || editorDocumentKeyRef.current !== operationDocumentKey) return
      const cloudDraftMetadata = draftSnapshotMetadata(draft)
      const currentDraftMetadata = draftSnapshotMetadata(draftRef.current ?? submittedDraft)
      const recoveredDraftMetadata = sameDraftMetadata(currentDraftMetadata, submittedDraftMetadata)
        ? cloudDraftMetadata
        : currentDraftMetadata
      const recoveredMarkdown = markdownRef.current === submittedDraft.markdown ? draft.markdown : markdownRef.current
      const hasUnsavedChanges = recoveredMarkdown !== draft.markdown || !sameDraftMetadata(recoveredDraftMetadata, cloudDraftMetadata)
      let recoveryStored = true
      if (hasUnsavedChanges) {
        recoveryStored = writeEditorSnapshot({
          scope: `draft:${draft.id}`,
          source: 'draft',
          markdown: recoveredMarkdown,
          baseMarkdown: draft.markdown,
          baseUpdatedAt: draft.updatedAt,
          draftMetadata: recoveredDraftMetadata,
          baseDraftMetadata: cloudDraftMetadata,
        })
      } else {
        deleteEditorSnapshot(`draft:${draft.id}`)
      }
      recoverySnapshotRef.current = {
        scope: `draft:${draft.id}`,
        source: 'draft',
        markdown: recoveredMarkdown,
        baseMarkdown: draft.markdown,
        baseUpdatedAt: draft.updatedAt,
        draftMetadata: recoveredDraftMetadata,
        baseDraftMetadata: cloudDraftMetadata,
      }
      setState((current) => current.status === 'ready' && current.draft.id === operationDraftId
        ? {
            ...current,
            draft: { ...draft, ...(!sameDraftMetadata(draftSnapshotMetadata(current.draft), submittedDraftMetadata) ? draftSnapshotMetadata(current.draft) : undefined), markdown: current.draft.markdown },
            baseMarkdown: draft.markdown,
            baseDraftMetadata: cloudDraftMetadata,
            baseRelativeId: draft.relativeId,
            baseUpdatedAt: draft.updatedAt,
            ...(recoveryStored ? {} : { message: recoveryFailureMessage }),
          }
        : current)
      const errors = await validateMermaidMarkdown(draft.markdown)
      if (activeDraftIdRef.current !== operationRouteDraftId || editorDocumentKeyRef.current !== operationDocumentKey) return
      const latestDraftMetadata = draftSnapshotMetadata(draftRef.current ?? draft)
      if (markdownRef.current !== draft.markdown || !sameDraftMetadata(latestDraftMetadata, cloudDraftMetadata)) {
        setState((current) => current.status === 'ready' && current.draft.id === operationDraftId
          ? { ...current, saving: false, publishing: false, message: t('posts.mermaidPublishRetry') }
          : current)
        return
      }
      if (!recoveryStored) showRecoverySaveFailure()
      setMermaidErrors(errors)
      if (errors.length > 0) {
        setState((current) => current.status === 'ready' && current.draft.id === operationDraftId
          ? { ...current, saving: false, publishing: false, message: t('posts.mermaidPublishBlocked') }
          : current)
        return
      }
      const response = await sendJson<PublishDraftResponse>('/drafts/publish', 'POST', { draftId: draft.id })
      deleteEditorSnapshot(`draft:${draft.id}`)
      if (activeDraftIdRef.current === operationRouteDraftId && editorDocumentKeyRef.current === operationDocumentKey) {
        navigate('/drafts', { state: { message: `${t('drafts.published')}: ${response.commitSha}` } })
      }
    } catch (error) {
      setState((current) => current.status === 'ready' && current.draft.id === operationDraftId
        ? { ...current, saving: false, publishing: false, message: error instanceof Error ? error.message : 'Unknown error' }
        : current)
    } finally {
      operationInFlightRef.current = false
    }
  }

  const showStatusPanel = Boolean(state.message)
  const hasPendingEditRequests = Boolean(state.editRequests?.length)
  const snapshotScope = state.draft.id ? `draft:${state.draft.id}` : ''
  const resolveConflictWithCloud = () => {
    if (blockOperationDuringComposition()) return
    if (snapshotScope) deleteEditorSnapshot(snapshotScope)
    const cloudDraftMetadata = state.conflict?.cloudDraftMetadata ?? state.baseDraftMetadata
    const expectedMarkdown = markdownRef.current
    setState({
      ...state,
      draft: { ...state.draft, ...cloudDraftMetadata, markdown: state.conflict?.cloudMarkdown ?? state.draft.markdown },
      editRequests: [...(state.editRequests ?? []), { id: createMarkdownEditRequestId(), documentKey: editorDocumentKeyRef.current || draftDocumentKey(state.draft.id, temporaryDraftSessionId), kind: 'replace-document', markdown: state.conflict?.cloudMarkdown ?? state.draft.markdown, expectedMarkdown, source: 'conflict-resolution' }],
      conflict: undefined,
      message: undefined,
      baseMarkdown: state.conflict?.cloudMarkdown ?? state.baseMarkdown,
      baseDraftMetadata: cloudDraftMetadata,
    })
  }
  const resolveConflictWithLocal = (markdown = state.conflict?.localMarkdown ?? state.draft.markdown, message = t('conflict.cloudBehindLocal')) => {
    if (blockOperationDuringComposition()) return
    const localDraftMetadata = state.conflict?.localDraftMetadata ?? draftSnapshotMetadata(state.draft)
    const cloudDraftMetadata = state.conflict?.cloudDraftMetadata ?? state.baseDraftMetadata
    let recoveryStored = true
    if (snapshotScope) {
      recoveryStored = writeEditorSnapshot({
        scope: snapshotScope,
        source: 'draft',
        markdown,
        baseMarkdown: state.conflict?.cloudMarkdown ?? state.baseMarkdown,
        baseUpdatedAt: state.baseUpdatedAt,
        draftMetadata: localDraftMetadata,
        baseDraftMetadata: cloudDraftMetadata,
      })
    }
    const expectedMarkdown = markdownRef.current
    setState({
      ...state,
      draft: { ...state.draft, ...localDraftMetadata, markdown },
      editRequests: [...(state.editRequests ?? []), { id: createMarkdownEditRequestId(), documentKey: editorDocumentKeyRef.current || draftDocumentKey(state.draft.id, temporaryDraftSessionId), kind: 'replace-document', markdown, expectedMarkdown, source: 'conflict-resolution' }],
      conflict: undefined,
      message: recoveryStored ? message : recoveryFailureMessage,
      baseMarkdown: state.conflict?.cloudMarkdown ?? state.baseMarkdown,
      baseDraftMetadata: cloudDraftMetadata,
    })
  }
  return (
    <section className={mergeClasses(styles.page, styles.editorWorkspacePage)}>
      {relativeIdValidationMessage ? (
        <section className={styles.pageBanner} role="alert" aria-live="polite">
          <Text weight="semibold">{t('drafts.relativeIdSaveBlocked')}</Text>
          <Text>{relativeIdValidationMessage}</Text>
          <Text>{t('drafts.relativeIdSaveGuidance')}</Text>
        </section>
      ) : null}
      {mermaidErrors.length + mermaidRenderErrors.length > 0 ? (
        <section className={styles.pageBanner} role="alert" aria-live="polite">
          <Text weight="semibold">{t('editor.mermaidStatus')}</Text>
          {[...mermaidErrors, ...mermaidRenderErrors].map((error, index) => (
            <Text key={`${error.kind}-${error.index}-${error.line ?? 'unknown'}-${index}`}>
              {error.line ? `第 ${error.line} 行：` : ''}{error.message}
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
          notice={state.conflict.draftMetadataConflict ? t('conflict.draftMetadataConflict') : undefined}
          onUseCloud={resolveConflictWithCloud}
          onUseLocal={() => resolveConflictWithLocal(state.conflict?.localMarkdown, state.conflict?.legacy ? t('conflict.legacySnapshotDescription') : t('conflict.cloudBehindLocal'))}
          onApplyMerged={(markdown) => resolveConflictWithLocal(markdown, t('conflict.safeLocalRestored'))}
        />
      ) : null}
      <ArticleMarkdownWorkspace
        commandBar={(
          <DocumentCommandBar
            backLabel={t('actions.back')}
            onBack={() => navigate('/drafts')}
            title={state.draft.title.trim() || state.draft.relativeId || t('drafts.newDraft')}
            status={documentStatus}
            mobilePrimaryAction={<Button appearance="primary" size="small" icon={<SaveRegular />} onClick={save} disabled={!canSaveDraft || hasPendingEditRequests || state.saving || state.committing || state.publishing || state.deleting || state.assetOperationsInFlight}>{state.saving ? t('actions.saving') : t('drafts.saveDraft')}</Button>}
            mobileMoreActions={[
              { id: 'publish', label: t('drafts.publishDraft'), disabled: !state.draft.id || !canSaveDraft || hasPendingEditRequests || state.saving || state.committing || state.publishing || state.deleting || state.assetOperationsInFlight || mermaidErrors.length > 0, onSelect: publish },
              { id: 'delete', label: t('drafts.deleteDraft'), disabled: !state.draft.id || state.saving || state.committing || state.publishing || state.deleting || state.assetOperationsInFlight, onSelect: () => setDeleteConfirmationOpen(true) },
            ]}
            actions={<>
          <Button appearance="primary" icon={<SaveRegular />} onClick={save} disabled={!canSaveDraft || hasPendingEditRequests || state.saving || state.committing || state.publishing || state.deleting || state.assetOperationsInFlight}>
            {state.saving ? t('actions.saving') : t('drafts.saveDraft')}
          </Button>
          <Button icon={<RocketRegular />} onClick={publish} disabled={!state.draft.id || !canSaveDraft || hasPendingEditRequests || state.saving || state.committing || state.publishing || state.deleting || state.assetOperationsInFlight || mermaidErrors.length > 0}>
            {state.publishing ? t('actions.publishing') : t('drafts.publishDraft')}
          </Button>
          <DeleteDraftDialog open={deleteConfirmationOpen} onOpenChange={setDeleteConfirmationOpen} disabled={!state.draft.id || state.saving || state.committing || state.publishing || state.deleting || state.assetOperationsInFlight} onConfirm={remove} />
          <ChangeIdNote />
            </>}
          />
        )}
        auxiliaryPanel={(
          <div className={localStyles.auxiliaryPanel}>
        {showStatusPanel ? (
          <section className={localStyles.statusPanel}>
            <div className={localStyles.statusPanelHeader}>
              <Text weight="semibold">{t('drafts.statusPanelTitle')}</Text>
            </div>
            {state.message ? <Text>{state.message}</Text> : null}
          </section>
        ) : null}
        <Field
          label={t('drafts.relativeIdLabel')}
          validationState={!canSaveDraft ? 'error' : undefined}
          validationMessage={relativeIdValidationMessage}
        >
          <Input value={state.draft.relativeId} onChange={(_, data) => updateDraft({ relativeId: data.value })} placeholder="ap-csa/00-about-ap-csa" />
        </Field>
        {assetPublicUrlDebug ? <DraftIdDebugPanel draft={state.draft} baseRelativeId={state.baseRelativeId} normalizedRelativeId={normalizedRelativeId} assets={state.assets} /> : null}
        <MarkdownAssetPanel
          ref={assetPanelRef}
          documentKey={editorDocumentKeyRef.current || draftDocumentKey(state.draft.id, temporaryDraftSessionId)}
          relativeId={state.draft.relativeId}
          draftId={state.draft.id}
          assets={state.assets}
          sourceAssets={state.sourceAssets}
          onAssetsChange={updateAssets}
          onDraftIdChange={(id) => {
            if (!state.draft.id && id) {
              const fromScope = draftSnapshotScope('', temporaryDraftSessionId)
              const migrated = migrateDraftSnapshotAfterIdAssignment(fromScope, draftSnapshotScope(id, temporaryDraftSessionId), recoverySnapshotRef)
              if (!migrated) showRecoverySaveFailure()
            }
            updateDraft({ id })
          }}
          onInsertMarkdown={insertMarkdown}
          onMarkdownPathReplace={replaceMarkdownPath}
          onSourceAssetDelete={deleteSourceAssetFromDraft}
          onOperationBusyChange={reportAssetOperationBusy}
          uploadDisabled={!canSaveDraft || Boolean(state.saving || state.committing || state.publishing || state.deleting || state.assetOperationsInFlight)}
          operationsDisabled={Boolean(state.saving || state.committing || state.publishing || state.deleting || state.assetOperationsInFlight)}
        />
          </div>
        )}
        markdown={state.draft.markdown}
        onChange={(markdown) => setState((current) => current.status === 'ready' && !current.committing && !current.publishing && !current.deleting
          ? { ...current, draft: { ...current.draft, markdown }, message: undefined }
          : current)}
        resolveResourceUrl={resolveResourceUrl}
        assets={state.assets}
        onAssetObjectUrlsChange={(assetObjectUrls) =>
          setState((current) => (current.status === 'ready' ? { ...current, assetObjectUrls } : current))
        }
        editRequest={state.editRequests?.[0]}
        onEditConsumed={(id) =>
          setState((current) => current.status === 'ready' ? consumeMarkdownEditRequest(current, id) : current)
        }
        onEditRejected={(request, currentMarkdown) => {
          if (request.kind !== 'replace-document') return
          setState((current) => {
            if (current.status !== 'ready' || !current.editRequests?.some((item) => item.id === request.id)) return current
            const localMetadata = draftSnapshotMetadata(current.draft)
            const next = consumeMarkdownEditRequest(current, request.id)
            return {
              ...next,
              draft: { ...current.draft, markdown: currentMarkdown },
              conflict: {
                baseMarkdown: request.expectedMarkdown,
                cloudMarkdown: request.markdown,
                localMarkdown: currentMarkdown,
                cloudDraftMetadata: current.baseDraftMetadata,
                localDraftMetadata: localMetadata,
              },
              message: t('editor.externalUpdateConflict'),
            }
          })
        }}
        onPasteImages={(files, anchorId, finishAnchor) => {
          if (!saveInFlightRef.current && !operationInFlightRef.current && !assetOperationsInFlightRef.current
            && !assetPanelRef.current?.isOperationBusy() && !state.saving && !state.committing && !state.publishing && !state.deleting) {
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
        onSaveShortcut={save}
        onMermaidRenderErrorsChange={setMermaidRenderErrors}
        onMermaidValidationErrorsChange={setMermaidErrors}
        documentKey={editorDocumentKeyRef.current || draftDocumentKey(state.draft.id, temporaryDraftSessionId)}
        readOnly={Boolean(state.publishing || state.committing || state.deleting)}
      />
    </section>
  )
}

function ChangeIdNote() {
  const { t } = useTranslation()
  return <Text>{t('drafts.changeIdNote')}</Text>
}

function DraftIdDebugPanel({
  draft,
  baseRelativeId,
  normalizedRelativeId,
  assets,
}: {
  draft: DraftRecord
  baseRelativeId: string
  normalizedRelativeId: string
  assets: DraftAsset[]
}) {
  const localStyles = useStyles()
  const changedFromSource = Boolean(draft.sourceRelativeId && draft.sourceRelativeId !== normalizedRelativeId)
  const changedFromLoaded = Boolean(baseRelativeId && baseRelativeId !== normalizedRelativeId)
  if (!changedFromSource && !changedFromLoaded) return null

  return (
    <section className={localStyles.statusPanel}>
      <Text weight="semibold">ID mapping debug</Text>
      <Text>sourceRelativeId: {draft.sourceRelativeId || '-'}</Text>
      <Text>loadedRelativeId: {baseRelativeId || '-'}</Text>
      <Text>currentRelativeId: {draft.relativeId || '-'}</Text>
      <Text>normalizedRelativeId: {normalizedRelativeId || '-'}</Text>
      <Text>draftId: {draft.id || '-'}</Text>
      {assets.length > 0 ? (
        <ul style={{ display: 'grid', gap: tokens.spacingVerticalXS, margin: 0, paddingInlineStart: '18px' }}>
          {assets.map((asset) => (
            <li key={asset.key}>
              <Text block>asset.relativeId: {asset.relativeId}</Text>
              <Text block>r2Key: {asset.key}</Text>
              <Text block>markdownPath: {asset.markdownPath}</Text>
              <Text block>finalRepoPath: {asset.finalRepoPath}</Text>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

function DeleteDraftDialog({ disabled, onConfirm, open, onOpenChange }: { disabled?: boolean; onConfirm: () => void; open: boolean; onOpenChange: (open: boolean) => void }) {
  const localStyles = useStyles()
  const { t } = useTranslation()

  return (
    <>
      <Button appearance="subtle" icon={<DeleteRegular />} disabled={disabled} onClick={() => onOpenChange(true)}>
        {t('drafts.deleteDraft')}
      </Button>
      <Dialog open={open} modalType="modal" onOpenChange={(_, data) => !disabled && onOpenChange(data.open)}>
        <DialogSurface className={localStyles.confirmSurface}>
          <DialogBody>
            <DialogTitle>{t('drafts.confirmDeleteTitle')}</DialogTitle>
            <DialogContent>{t('drafts.confirmDeleteDescription')}</DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => onOpenChange(false)} disabled={disabled}>{t('actions.cancel')}</Button>
              <Button appearance="primary" className={localStyles.dangerPrimaryButton} icon={<DeleteRegular />} disabled={disabled} onClick={() => { onOpenChange(false); onConfirm() }}>
                {t('drafts.deleteDraft')}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  )
}
