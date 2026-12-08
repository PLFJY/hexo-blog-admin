import { getUserFacingErrorMessage } from '../lib/errorMessage'
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Text, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { DeleteRegular, RocketRegular, SaveRegular } from '@fluentui/react-icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { useAdminBackground } from '../app/AdminBackgroundContext'
import { ArticleMarkdownWorkspace } from '../components/ArticleMarkdownWorkspace'
import { ArticleAuxiliaryTabs } from '../components/ArticleAuxiliaryTabs'
import { ArticlePropertiesPanel } from '../components/ArticlePropertiesPanel'
import { DocumentCommandBar } from '../components/DocumentCommandBar'
import type { MarkdownEditRequest } from '../components/MarkdownEditor'
import { appendMarkdownEditRequest, consumeMarkdownEditRequest, createMarkdownEditRequestId } from '../lib/markdownEditRequest'
import { getEditorDocumentStatus } from '../lib/editorDocumentStatus'
import { EditorConflictResolverDialog } from '../components/EditorConflictResolverDialog'
import { createMergeHunks } from '../lib/markdownDiff'
import { ErrorState } from '../components/ErrorState'
import { ContentPresence } from '../components/ContentPresence'
import { LoadingState } from '../components/LoadingState'
import { PendingIcon } from '../components/PendingIcon'
import type { MermaidRenderError } from '../components/MarkdownPreview'
import { MarkdownAssetPanel } from '../components/MarkdownAssetPanel'
import type { MarkdownAssetPanelHandle } from '../components/MarkdownAssetPanel'
import { decideDraftMetadataRecovery, decideEditorConflict, sameDraftMetadata } from '../lib/editorConflict'
import { copyEditorSnapshot, deleteEditorSnapshot, readEditorSnapshot, writeEditorSnapshot, type DraftSnapshotMetadata } from '../lib/editorSnapshot'
import { getCachedAdminIndex, setCachedAdminIndex } from '../lib/indexCache'
import { ApiError, getJson, sendJson } from '../lib/apiClient'
import { resolveMarkdownResourceUrl } from '../lib/markdownResource'
import { useEditorSnapshotPersistence } from '../lib/useEditorSnapshotPersistence'
import { readDraftCloudAutoSaveEnabled, subscribeDraftCloudAutoSavePreference } from '../lib/draftAutoSavePreference'
import { createTemporaryDraftSessionId, watchTemporaryDraftSession } from '../lib/draftSessionIdentity'
import { DraftSaveCoordinator, type DraftSaveTask } from '../lib/draftSaveCoordinator'
import { validateMermaidMarkdown } from '../lib/mermaidValidation'
import type { PublicConfigResponse } from '../shared/apiTypes'
import type { DraftAsset, DraftAssetListResponse } from '../shared/assetTypes'
import type { DraftListResponse, DraftRecord, PublishDraftResponse } from '../shared/draftTypes'
import { matchesMarkdownAfterDateNormalization } from '../shared/frontMatter'
import { createAssetFingerprint, createPublishBinding } from '../shared/publishBinding'
import { replaceMarkdownImagePaths, removeMarkdownImageReferences } from '../shared/markdownAssets'
import type { PostAsset, PostAssetIndexResponse, PostContentResponse, PostTreeResponse } from '../shared/postTypes'
import { buildPostAssetPaths, buildPostPaths } from '../features/posts/postPathUtils'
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
  changeIdNote: {
    flex: '0 1 240px',
    minWidth: 0,
    maxWidth: '240px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    '@media (max-width: 1280px)': { display: 'none' },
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
  publishSurface: {
    width: 'min(520px, calc(100vw - 32px))',
    maxWidth: 'min(520px, calc(100vw - 32px))',
  },
  publishContent: {
    display: 'grid',
    gap: tokens.spacingVerticalL,
    minWidth: 0,
  },
  publishDetails: {
    display: 'grid',
    gap: tokens.spacingVerticalS,
    margin: 0,
    padding: `${tokens.spacingVerticalM} 0`,
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    minWidth: 0,
  },
  publishTitle: { overflowWrap: 'anywhere' },
  publishDetail: {
    display: 'grid',
    gridTemplateColumns: 'max-content minmax(0, 1fr)',
    gap: tokens.spacingHorizontalM,
    alignItems: 'baseline',
    minWidth: 0,
    '& dt': { color: tokens.colorNeutralForeground3 },
    '& dd': { margin: 0, color: tokens.colorNeutralForeground2, overflowWrap: 'anywhere' },
  },
  publishActions: {
    '& button': { whiteSpace: 'nowrap', width: 'auto', minWidth: '96px' },
    '@media (max-width: 360px)': { '& button': { minWidth: 0 } },
  },
  publishError: { color: tokens.colorStatusDangerForeground1, overflowWrap: 'anywhere' },
  confirmActions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: tokens.spacingHorizontalS,
  },
  legacyReviewSurface: {
    width: 'min(980px, calc(100vw - 32px))',
    maxWidth: 'min(980px, calc(100vw - 32px))',
  },
  legacyReviewContent: {
    display: 'grid',
    gap: tokens.spacingVerticalM,
    maxHeight: 'min(72vh, 720px)',
    overflowY: 'auto',
  },
  legacyReviewHunks: {
    display: 'grid',
    gap: tokens.spacingVerticalM,
  },
  legacyReviewHunk: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
    gap: tokens.spacingHorizontalM,
    '@media (max-width: 720px)': { gridTemplateColumns: '1fr' },
  },
  legacyReviewCode: {
    minWidth: 0,
    maxHeight: '220px',
    overflow: 'auto',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    padding: tokens.spacingVerticalS,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
  },
})

const emptyDraft = (): DraftRecord => ({
  id: '',
  generationId: '',
  relativeId: '',
  sourceRelativeId: undefined,
  title: '',
  markdown: `---\ntitle: \ndate: ${new Date().toISOString()}\ntags:\n---\n\n`,
  updatedAt: new Date().toISOString(),
  revision: 0,
})

const draftSnapshotScope = (draftId: string, sessionId: string) => draftId ? `draft:${draftId}:session:${sessionId}` : `draft:new:${sessionId}`
const draftDocumentKey = (draftId: string, sessionId: string) => draftId ? `draft:${draftId}:session:${sessionId}` : `draft:new:${sessionId}`

function recoveredDraftRelativeId(relativeId: string, drafts: DraftRecord[], postRelativeIds: string[]) {
  const base = normalizeRelativeId(relativeId) || 'recovered-draft'
  const occupied = new Set([...drafts.map((draft) => draft.relativeId), ...postRelativeIds])
  const stem = `${base}-recovered`
  if (!occupied.has(stem)) return stem
  let suffix = 2
  while (occupied.has(`${stem}-${suffix}`)) suffix += 1
  return `${stem}-${suffix}`
}

type DraftCloudSaveTask = DraftSaveTask & {
  sessionId: string
  draft: DraftRecord
  markdown: string
  relativeId: string
  previousRelativeId: string
  snapshotScope: string
  refreshAssets: boolean
}

class RetryableDraftSaveError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'RetryableDraftSaveError'
  }
}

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

function latestDraftFromConflict(error: unknown): DraftRecord | undefined {
  if (!(error instanceof ApiError) || error.status !== 409 || typeof error.payload !== 'object' || error.payload === null) return undefined
  const latest = (error.payload as { latestDraft?: unknown }).latestDraft
  if (typeof latest !== 'object' || latest === null) return undefined
  const draft = latest as Partial<DraftRecord>
  return typeof draft.id === 'string' && typeof draft.relativeId === 'string' && typeof draft.markdown === 'string'
    ? draft as DraftRecord
    : undefined
}

function makeDraftCloudSaveTask(
  draft: DraftRecord,
  markdown: string,
  sessionKey: string,
  sessionId: string,
  localVersion: number,
  refreshAssets = false,
  previousRelativeId = draft.relativeId,
): DraftCloudSaveTask {
  return {
    sessionKey,
    localVersion,
    sessionId,
    draft: { ...draft, relativeId: normalizeRelativeId(draft.relativeId) },
    markdown,
    relativeId: normalizeRelativeId(draft.relativeId),
    previousRelativeId,
    snapshotScope: draftSnapshotScope(draft.id, sessionId),
    refreshAssets,
  }
}

type PendingDraftPublish = { operationId: string; revision: number; relativeId: string; generationId: string; assetFingerprint: string; binding: string }

function draftPublishStorageKey(draftId: string, sessionId: string) {
  return `draft-publish-operation:${sessionId}:${draftId}`
}

function getDraftPublishOperation(draft: DraftRecord, sessionId: string, assetFingerprint: string, binding: string): { operationId: string; existing: boolean } {
  const key = draftPublishStorageKey(draft.id, sessionId)
  try {
    const raw = window.sessionStorage.getItem(key)
    if (raw) {
      const previous = JSON.parse(raw) as Partial<PendingDraftPublish>
      if (typeof previous.operationId === 'string' && previous.revision === draft.revision && previous.relativeId === draft.relativeId
        && previous.generationId === draft.generationId && previous.assetFingerprint === assetFingerprint && previous.binding === binding) {
        return { operationId: previous.operationId, existing: true }
      }
    }
    const operationId = crypto.randomUUID()
    window.sessionStorage.setItem(key, JSON.stringify({ operationId, revision: draft.revision, relativeId: draft.relativeId, generationId: draft.generationId, assetFingerprint, binding } satisfies PendingDraftPublish))
    return { operationId, existing: false }
  } catch {
    return { operationId: crypto.randomUUID(), existing: false }
  }
}

function hasPendingDraftPublish(draft: DraftRecord, sessionId: string) {
  try {
    const raw = window.sessionStorage.getItem(draftPublishStorageKey(draft.id, sessionId))
    if (!raw) return false
    const pending = JSON.parse(raw) as Partial<PendingDraftPublish>
    return typeof pending.operationId === 'string'
      && pending.revision === draft.revision
      && pending.relativeId === draft.relativeId
      && pending.generationId === draft.generationId
  } catch {
    return false
  }
}

function clearDraftPublishOperation(draftId: string, sessionId: string) {
  try {
    window.sessionStorage.removeItem(draftPublishStorageKey(draftId, sessionId))
  } catch {
    // The operation can still be retried from the current page after a storage failure.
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
      postIndex: PostTreeResponse
      publicConfig?: PublicConfigResponse
      postRelativeIds: string[]
      editRequests?: MarkdownEditRequest[]
      settledPropertyRequestId?: string
      assetObjectUrls: Record<string, string>
      message?: string
      saving?: boolean
      committing?: boolean
      publishing?: boolean
      deleting?: boolean
      publishedCleanupPending?: boolean
      cloudDraftDeleted?: boolean
      legacySourceReview?: { relativeId: string; markdown: string; sha?: string }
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
        cloudRevision?: number
        cloudUpdatedAt?: string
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
  const [cloudAutoSaveEnabled, setCloudAutoSaveEnabled] = useState(readDraftCloudAutoSaveEnabled)
  const allowLegacySnapshotRecoveryRef = useRef(!startNewDraft)
  const draftId = params.get('draftId') ?? ''
  const activeDraftIdRef = useRef(draftId)
  activeDraftIdRef.current = draftId
  const renamedFrom = params.get('renamedFrom') ?? ''
  const [state, setState] = useState<State>({ status: 'loading' })
  const legacySourceMarkdown = state.status === 'ready' ? state.legacySourceReview?.markdown : undefined
  const legacyDraftMarkdown = state.status === 'ready' ? state.draft.markdown : undefined
  const legacyReviewHunks = useMemo(() => legacySourceMarkdown !== undefined && legacyDraftMarkdown !== undefined
    ? createMergeHunks({ cloudMarkdown: legacySourceMarkdown, localMarkdown: legacyDraftMarkdown })
    : [], [legacyDraftMarkdown, legacySourceMarkdown])
  const stateRef = useRef(state)
  stateRef.current = state
  const [deleteConfirmationOpen, setDeleteConfirmationOpen] = useState(false)
  const [publishConfirmationOpen, setPublishConfirmationOpen] = useState(false)
  const draftRef = useRef<DraftRecord | null>(null)
  const [mermaidErrors, setMermaidErrors] = useState<MermaidRenderError[]>([])
  const [mermaidRenderErrors, setMermaidRenderErrors] = useState<MermaidRenderError[]>([])
  const markdownRef = useRef('')
  const pollTimer = useRef<number | undefined>(undefined)
  const assetPanelRef = useRef<MarkdownAssetPanelHandle>(null)
  const retainedDraftIdRef = useRef('')
  const editorDocumentKeyRef = useRef('')
  const saveInFlightRef = useRef(false)
  const localVersionRef = useRef(0)
  const isComposingRef = useRef(false)
  const [isComposing, setIsComposing] = useState(false)
  const confirmedDraftBySessionRef = useRef(new Map<string, DraftRecord>())
  const pendingPublishOperationsRef = useRef(new Map<string, PendingDraftPublish>())
  const saveTaskRef = useRef<(task: DraftCloudSaveTask) => Promise<DraftRecord>>(async () => {
    throw new Error('Draft save is not ready')
  })
  const coordinatorErrorRef = useRef<(error: unknown, task: DraftCloudSaveTask) => boolean>(() => false)
  const saveCoordinatorRef = useRef<DraftSaveCoordinator<DraftCloudSaveTask, DraftRecord> | null>(null)
  if (!saveCoordinatorRef.current) {
    saveCoordinatorRef.current = new DraftSaveCoordinator({
      save: (task) => saveTaskRef.current(task),
      onError: (error, task) => coordinatorErrorRef.current(error, task),
      retryDelay: (attempt, error) => error instanceof ApiError && error.retryAfterMs !== undefined
        ? Math.min(error.retryAfterMs, 10 * 60 * 1_000)
        : Math.min(1_000 * 2 ** (attempt - 1), 15_000),
    })
  }
  const operationInFlightRef = useRef(false)
  const assetOperationsInFlightRef = useRef(false)
  const editorComposingRef = useRef(false)
  const onCompositionStateChange = useCallback((composing: boolean) => {
    editorComposingRef.current = composing
    isComposingRef.current = composing
    setIsComposing(composing)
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
  const recoverySnapshot: Parameters<typeof writeEditorSnapshot>[0] | null = state.status === 'ready' && !state.snapshotDisabled
    ? {
        scope: draftSnapshotScope(state.draft.id, temporaryDraftSessionId),
        source: 'draft',
        markdown: state.draft.markdown,
        baseMarkdown: state.baseMarkdown,
        baseRevision: state.draft.revision?.toString(),
        baseUpdatedAt: state.baseUpdatedAt,
        draftMetadata: draftSnapshotMetadata(state.draft),
        baseDraftMetadata: state.baseDraftMetadata,
      }
    : null
  const activeSnapshotScope = state.status === 'ready'
    ? draftSnapshotScope(state.draft.id, temporaryDraftSessionId)
    : draftSnapshotScope(draftId, temporaryDraftSessionId)
  const { status: recoveryStatus } = useEditorSnapshotPersistence(recoverySnapshotRef, recoverySnapshot, showRecoverySaveFailure, activeSnapshotScope)
  const cloudSaveDraft = state.status === 'ready' ? state.draft : undefined
  const cloudSaveBaseMarkdown = state.status === 'ready' ? state.baseMarkdown : undefined
  const cloudSaveBaseMetadata = state.status === 'ready' ? state.baseDraftMetadata : undefined
  const cloudSaveHasConflict = state.status === 'ready' && Boolean(state.conflict)
  const cloudSaveCommitting = state.status === 'ready' && Boolean(state.committing)
  const cloudSavePublishing = state.status === 'ready' && Boolean(state.publishing)
  const cloudSaveDeleting = state.status === 'ready' && Boolean(state.deleting)
  const cloudSaveCleanupPending = state.status === 'ready' && Boolean(state.publishedCleanupPending)
  const cloudSaveDraftDeleted = state.status === 'ready' && Boolean(state.cloudDraftDeleted)
  const cloudSaveAssetOperation = state.status === 'ready' && Boolean(state.assetOperationsInFlight)
  const cloudSaveHasRequests = state.status === 'ready' && Boolean(state.editRequests?.length)

  useEffect(() => subscribeDraftCloudAutoSavePreference(setCloudAutoSaveEnabled), [])

  useEffect(() => {
    const sessionKey = editorDocumentKeyRef.current || draftDocumentKey(cloudSaveDraft?.id ?? draftId, temporaryDraftSessionId)
    if (!cloudSaveDraft || !cloudSaveBaseMarkdown || !cloudSaveBaseMetadata) {
      saveCoordinatorRef.current?.cancelSession(sessionKey)
      return
    }
    if (cloudSavePublishing) return
    const dirty = cloudSaveDraft.markdown !== cloudSaveBaseMarkdown
      || !sameDraftMetadata(draftSnapshotMetadata(cloudSaveDraft), cloudSaveBaseMetadata)
    const eligible = cloudAutoSaveEnabled
      && Boolean(cloudSaveDraft.id)
      && cloudSaveDraft.revision > 0
      && cloudSaveDraft.relativeId === cloudSaveBaseMetadata.relativeId
      && dirty
      && !cloudSaveHasConflict
      && !cloudSaveCommitting
      && !cloudSaveDeleting
      && !cloudSaveCleanupPending
      && !cloudSaveDraftDeleted
      && !cloudSaveAssetOperation
      && !cloudSaveHasRequests
      && !isComposing
    if (!eligible) {
      saveCoordinatorRef.current?.cancelSession(sessionKey)
      return
    }
    saveCoordinatorRef.current?.schedule(makeDraftCloudSaveTask(
      cloudSaveDraft,
      cloudSaveDraft.markdown,
      sessionKey,
      temporaryDraftSessionId,
      localVersionRef.current,
      false,
      cloudSaveBaseMetadata.relativeId,
    ))
  }, [
    isComposing,
    cloudAutoSaveEnabled,
    cloudSaveDraft,
    cloudSaveBaseMarkdown,
    cloudSaveBaseMetadata,
    cloudSaveHasConflict,
    cloudSaveCommitting,
    cloudSavePublishing,
    cloudSaveDeleting,
    cloudSaveCleanupPending,
    cloudSaveDraftDeleted,
    cloudSaveAssetOperation,
    cloudSaveHasRequests,
    draftId,
    temporaryDraftSessionId,
  ])

  useEffect(() => {
    const flushPendingCloudSaves = () => {
      const current = stateRef.current
      if (cloudAutoSaveEnabled && current.status === 'ready') {
        const dirty = current.draft.markdown !== current.baseMarkdown
          || !sameDraftMetadata(draftSnapshotMetadata(current.draft), current.baseDraftMetadata)
        if (current.draft.id && current.draft.revision > 0
          && current.draft.relativeId === current.baseDraftMetadata.relativeId
          && dirty && !current.conflict && !current.committing && !current.publishing && !current.deleting
          && !current.publishedCleanupPending && !current.cloudDraftDeleted && !current.assetOperationsInFlight && !current.editRequests?.length
          && !editorComposingRef.current) {
          const sessionKey = editorDocumentKeyRef.current || draftDocumentKey(current.draft.id, temporaryDraftSessionId)
          saveCoordinatorRef.current?.schedule(makeDraftCloudSaveTask(
            current.draft,
            current.draft.markdown,
            sessionKey,
            temporaryDraftSessionId,
            localVersionRef.current,
            false,
            current.baseDraftMetadata.relativeId,
          ))
        }
      }
      void saveCoordinatorRef.current?.flushAll().catch(() => undefined)
    }
    window.addEventListener('online', flushPendingCloudSaves)
    return () => window.removeEventListener('online', flushPendingCloudSaves)
  }, [cloudAutoSaveEnabled, temporaryDraftSessionId])

  useEffect(() => {
    setTemporarySessionReady(false)
    return watchTemporaryDraftSession(temporaryDraftSessionId, (duplicate) => {
      if (duplicate) {
        const nextSessionId = createTemporaryDraftSessionId(true)
        copyEditorSnapshot(
          draftSnapshotScope(draftId, temporaryDraftSessionId),
          draftSnapshotScope(draftId, nextSessionId),
        )
        setTemporaryDraftSessionId(nextSessionId)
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
          if (draft.id && snapshot.kind === 'none' && allowLegacySnapshotRecoveryRef.current) {
            const legacyScope = readEditorSnapshot(`draft:${draft.id}`)
            if (legacyScope.kind === 'v2' && legacyScope.snapshot.source === 'draft') {
              if (writeEditorSnapshot({ ...legacyScope.snapshot, scope: snapshotScope })) {
                deleteEditorSnapshot(`draft:${draft.id}`)
                snapshot = readEditorSnapshot(snapshotScope)
              }
            }
          }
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
            postIndex,
            publicConfig,
            postRelativeIds: postIndex.posts.map((post) => post.relativeId),
            assetObjectUrls: {},
            message,
            baseMarkdown,
            baseDraftMetadata,
            baseRelativeId: renamedFrom || draft.relativeId,
            baseUpdatedAt: draft.updatedAt,
            conflict,
            publishedCleanupPending: Boolean(draft.id && hasPendingDraftPublish(draft, temporaryDraftSessionId)),
          })
          editorDocumentKeyRef.current = draftDocumentKey(draft.id, temporaryDraftSessionId)
          localVersionRef.current = 0
          if (draft.id) confirmedDraftBySessionRef.current.set(editorDocumentKeyRef.current, draft)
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
                        postIndex: freshIndex,
                        postRelativeIds: freshIndex.posts.map((post) => post.relativeId),
                      }
                    : current,
                )
              })
              .catch(() => undefined)
          }
        })
        .catch((error: unknown) => {
          if (!disposed) setState({ status: 'error', message: getUserFacingErrorMessage(error) })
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
    setState((current) => {
      if (current.status !== 'ready' || current.committing || current.publishing || current.deleting) return current
      const draft = { ...current.draft, ...patch }
      const localMetadata = draftSnapshotMetadata(draft)
      const metadataChanged = !sameDraftMetadata(localMetadata, draftSnapshotMetadata(current.draft))
      if (metadataChanged) localVersionRef.current += 1
      return {
        ...current,
        draft,
        ...(current.conflict ? {
          conflict: {
            ...current.conflict,
            localDraftMetadata: localMetadata,
            draftMetadataConflict: !sameDraftMetadata(current.conflict.cloudDraftMetadata, current.baseDraftMetadata)
              && !sameDraftMetadata(localMetadata, current.baseDraftMetadata),
          },
        } : {}),
        message: undefined,
      }
    })

  const updateMarkdown = (markdown: string) => {
    if (markdown !== markdownRef.current) {
      markdownRef.current = markdown
      localVersionRef.current += 1
    }
    setState((current) => current.status === 'ready' && !current.committing && !current.publishing && !current.deleting
      ? {
          ...current,
          draft: { ...current.draft, markdown },
          ...(current.conflict ? { conflict: { ...current.conflict, localMarkdown: markdown } } : {}),
          message: undefined,
        }
      : current)
  }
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
  const canSaveDraft = !relativeIdValidationMessage && !state.conflict && !state.cloudDraftDeleted
  const draftMetadataIsSynced = sameDraftMetadata(draftSnapshotMetadata(state.draft), state.baseDraftMetadata)
  const draftContentIsSynced = state.draft.markdown === state.baseMarkdown && draftMetadataIsSynced
  const documentStatus = relativeIdValidationMessage
    ? t('drafts.relativeIdSaveGuidance')
    : !state.draft.id && draftContentIsSynced
    ? t('drafts.localCloudDraftNote')
    : getEditorDocumentStatus({
        hasConflict: Boolean(state.conflict),
        busy: publishConfirmationOpen ? undefined : state.saving ? t('actions.saving') : state.committing || state.publishing ? t('actions.submitting') : undefined,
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
    if (state.status !== 'ready' || state.committing || state.publishing || state.deleting || state.publishedCleanupPending) return undefined
    const id = createMarkdownEditRequestId()
    setState((current) => current.status === 'ready' && !current.committing && !current.publishing && !current.deleting
      ? appendMarkdownEditRequest(current, { id, documentKey: editorDocumentKeyRef.current || draftDocumentKey(current.draft.id, temporaryDraftSessionId), kind: 'insert', text, anchorId })
      : current)
    return id
  }
  const replaceMarkdownPath = (oldPath: string, newPath: string, oldFilename?: string, newFilename?: string) => {
    if (operationInFlightRef.current || state.committing || state.publishing || state.deleting) return
    void oldFilename
    void newFilename
    const nextMarkdown = replaceMarkdownImagePaths(state.draft.markdown, oldPath, newPath)
    if (nextMarkdown !== state.draft.markdown) {
      localVersionRef.current += 1
      markdownRef.current = nextMarkdown
    }
    setState((current) =>
      current.status === 'ready'
        ? {
            ...current,
            draft: { ...current.draft, markdown: nextMarkdown },
            message: undefined,
            editRequests: [...(current.editRequests ?? []), { id: createMarkdownEditRequestId(), documentKey: editorDocumentKeyRef.current || draftDocumentKey(current.draft.id, temporaryDraftSessionId), kind: 'replace-image-path', oldPath, newPath }],
          }
        : current,
    )
  }
  const deleteSourceAssetFromDraft = (asset: PostAsset) => {
    if (blockOperationDuringComposition()) return
    if (operationInFlightRef.current || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || saveInFlightRef.current || state.status !== 'ready' || state.committing || state.publishing || state.deleting || state.publishedCleanupPending) return
    operationInFlightRef.current = true
    const operationDocumentKey = editorDocumentKeyRef.current
    const operationDraft = state.draft
    const operationBaseDraftMetadata = state.baseDraftMetadata
    const operationScope = draftSnapshotScope(operationDraft.id, temporaryDraftSessionId)
    const nextMarkdown = removeMarkdownImageReferences(state.draft.markdown, asset.markdownPath)
    if (nextMarkdown !== state.draft.markdown) {
      localVersionRef.current += 1
      markdownRef.current = nextMarkdown
    }
    setState((current) => current.status === 'ready' && current.draft.id === operationDraft.id
      ? { ...current, saving: true, committing: true, message: t('assets.submittingDelete') }
      : current)
    const sourceRelativeId = asset.postRelativeId || operationDraft.sourceRelativeId || operationDraft.relativeId
    void getJson<PostContentResponse>(`/posts/content?relativeId=${encodeURIComponent(sourceRelativeId)}`)
      .then(({ sha }) => sendJson<{ commitSha: string; markdown: string }>('/posts/asset/delete', 'POST', {
        relativeId: sourceRelativeId,
        repoPath: asset.repoPath,
        markdownPath: asset.markdownPath,
        expectedSha: sha,
      }))
      .then(async (response) => {
        const savedDraft = operationDraft.id
          ? await sendJson<DraftRecord>(`/drafts/${encodeURIComponent(operationDraft.id)}`, 'PUT', {
              ...operationDraft,
              markdown: nextMarkdown,
              expectedRevision: operationDraft.revision,
              expectedGenerationId: operationDraft.generationId,
            })
          : { ...operationDraft, markdown: nextMarkdown }
        if (savedDraft.id) confirmedDraftBySessionRef.current.set(operationDocumentKey, savedDraft)
        const baseDraftMetadata = savedDraft.id ? draftSnapshotMetadata(savedDraft) : operationBaseDraftMetadata
        const snapshot = {
          scope: operationScope,
          source: 'draft' as const,
          markdown: savedDraft.markdown,
          baseMarkdown: operationDraft.id ? savedDraft.markdown : state.baseMarkdown,
          baseRevision: savedDraft.revision?.toString(),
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
        ? { ...current, saving: false, committing: false, message: getUserFacingErrorMessage(error) }
        : current))
      .finally(() => { operationInFlightRef.current = false })
  }
  const applyDraftCloudConflict = (latestDraft: DraftRecord, message = t('conflict.conflictDetected')) => {
    const sessionKey = editorDocumentKeyRef.current
    setState((current) => {
      if (current.status !== 'ready' || editorDocumentKeyRef.current !== sessionKey) return current
      const cloudMetadata = draftSnapshotMetadata(latestDraft)
      const localMetadata = draftSnapshotMetadata(current.draft)
      return {
        ...current,
        draft: { ...current.draft, id: latestDraft.id, revision: latestDraft.revision },
        saving: false,
        message,
        conflict: {
          cloudMarkdown: latestDraft.markdown,
          localMarkdown: current.draft.markdown,
          baseMarkdown: current.baseMarkdown,
          cloudDraftMetadata: cloudMetadata,
          localDraftMetadata: localMetadata,
          draftMetadataConflict: !sameDraftMetadata(cloudMetadata, current.baseDraftMetadata)
            && !sameDraftMetadata(localMetadata, current.baseDraftMetadata),
          cloudRevision: latestDraft.revision,
          cloudUpdatedAt: latestDraft.updatedAt,
        },
      }
    })
  }

  const performDraftCloudSave = async (task: DraftCloudSaveTask): Promise<DraftRecord> => {
    const confirmed = confirmedDraftBySessionRef.current.get(task.sessionKey)
    const currentDraft = confirmed ?? task.draft
    const submittedDraft = { ...currentDraft, relativeId: task.relativeId }
    const submittedMetadata = draftSnapshotMetadata(submittedDraft)
    const method = submittedDraft.id ? 'PUT' : 'POST'
    const path = submittedDraft.id ? `/drafts/${encodeURIComponent(submittedDraft.id)}` : '/drafts'
    const sessionIsCurrent = () => editorDocumentKeyRef.current === task.sessionKey
    saveInFlightRef.current = true
    if (sessionIsCurrent()) setState((current) => current.status === 'ready' ? { ...current, saving: true, message: undefined } : current)

    let savedDraft: DraftRecord
    try {
      try {
        savedDraft = await sendJson<DraftRecord>(path, method, {
          ...submittedDraft,
          markdown: task.markdown,
          relativeId: task.relativeId,
          expectedRevision: submittedDraft.id ? submittedDraft.revision : undefined,
          expectedGenerationId: submittedDraft.id ? submittedDraft.generationId : undefined,
        })
      } catch (error) {
        let latestDraft = latestDraftFromConflict(error)
        const errorCode = error instanceof ApiError && typeof error.payload === 'object' && error.payload !== null
          ? (error.payload as { code?: unknown }).code
          : undefined
        const retryableConflict = error instanceof ApiError && error.status === 409
          && typeof error.payload === 'object' && error.payload !== null
          && errorCode === 'DRAFT_BUSY'
        const createMayHaveSucceeded = !submittedDraft.id && (
          !(error instanceof ApiError) || error.status === 408 || error.status >= 500
          || (error instanceof ApiError && error.status === 409 && (errorCode === 'DRAFT_EXISTS' || errorCode === 'RELATIVE_ID_EXISTS'))
        )
        if (!latestDraft && createMayHaveSucceeded) {
          try {
            const drafts = await getJson<DraftListResponse>('/drafts')
            latestDraft = drafts.drafts.find((draft) => draft.relativeId === task.relativeId)
          } catch {
            // Keep the local snapshot and let the bounded retry resolve the unknown create result.
          }
        }
        if (error instanceof ApiError && error.status === 409 && !latestDraft && !retryableConflict && submittedDraft.id) {
          latestDraft = await getJson<DraftRecord>(path)
        } else if ((!(error instanceof ApiError) || error.status === 408 || error.status >= 500) && submittedDraft.id) {
          try {
            latestDraft = await getJson<DraftRecord>(path)
          } catch {
            // Keep the recovery copy and let the bounded network retry resolve the unknown result.
          }
        }
        if (latestDraft) {
          const cloudMetadata = draftSnapshotMetadata(latestDraft)
          const matchesSubmitted = (latestDraft.markdown === task.markdown
            || (!submittedDraft.id && matchesMarkdownAfterDateNormalization(task.markdown, latestDraft.markdown)))
            && latestDraft.sourceRelativeId === submittedMetadata.sourceRelativeId
            && latestDraft.relativeId === task.relativeId
          if (matchesSubmitted) {
            savedDraft = latestDraft
          } else if (sessionIsCurrent()) {
            const current = stateRef.current
            const cloudMatchesBase = current.status === 'ready'
              && latestDraft.markdown === current.baseMarkdown
              && sameDraftMetadata(cloudMetadata, current.baseDraftMetadata)
            if (cloudMatchesBase) {
              confirmedDraftBySessionRef.current.set(task.sessionKey, latestDraft)
              setState((value) => value.status === 'ready' && editorDocumentKeyRef.current === task.sessionKey
                ? { ...value, draft: { ...value.draft, id: latestDraft!.id, revision: latestDraft!.revision }, saving: false }
                : value)
              throw new RetryableDraftSaveError('Cloud revision advanced without changing the document', { cause: error })
            }
            applyDraftCloudConflict(latestDraft)
            throw error
          } else {
            throw error
          }
        } else {
          throw error
        }
      }

      confirmedDraftBySessionRef.current.set(task.sessionKey, savedDraft)
      if (!sessionIsCurrent()) return savedDraft

      const latestState = stateRef.current
      if (latestState.status !== 'ready') return savedDraft
      const latestMarkdown = markdownRef.current
      const latestMetadata = draftSnapshotMetadata(draftRef.current ?? latestState.draft)
      const cloudMetadata = draftSnapshotMetadata(savedDraft)
      const recoveredMarkdown = latestMarkdown === task.markdown ? savedDraft.markdown : latestMarkdown
      const recoveredMetadata = sameDraftMetadata(latestMetadata, submittedMetadata) ? cloudMetadata : latestMetadata
      const hasUnsavedChanges = recoveredMarkdown !== savedDraft.markdown || !sameDraftMetadata(recoveredMetadata, cloudMetadata)
      let recoveryStored = true
      const savedSnapshotScope = draftSnapshotScope(savedDraft.id, task.sessionId)
      const recoverySnapshot = {
        scope: savedSnapshotScope,
        source: 'draft' as const,
        markdown: recoveredMarkdown,
        baseMarkdown: savedDraft.markdown,
        baseRevision: savedDraft.revision.toString(),
        baseUpdatedAt: savedDraft.updatedAt,
        draftMetadata: recoveredMetadata,
        baseDraftMetadata: cloudMetadata,
      }
      if (hasUnsavedChanges) {
        recoveryStored = writeEditorSnapshot(recoverySnapshot)
        if (recoveryStored && savedSnapshotScope !== task.snapshotScope) deleteEditorSnapshot(task.snapshotScope)
      } else {
        deleteEditorSnapshot(task.snapshotScope)
        deleteEditorSnapshot(savedSnapshotScope)
      }
      recoverySnapshotRef.current = recoverySnapshot

      setState((current) => {
        if (current.status !== 'ready' || editorDocumentKeyRef.current !== task.sessionKey) return current
        const hasNewerMarkdown = current.draft.markdown !== task.markdown
        const currentMetadata = draftSnapshotMetadata(current.draft)
        const hasNewerMetadata = !sameDraftMetadata(currentMetadata, submittedMetadata)
        const serverChangedMarkdown = savedDraft.markdown !== task.markdown
        const serverChangedMetadata = !sameDraftMetadata(cloudMetadata, submittedMetadata)
        const responseConflict = (serverChangedMarkdown && hasNewerMarkdown) || (serverChangedMetadata && hasNewerMetadata)
          ? {
              baseMarkdown: task.markdown,
              cloudMarkdown: savedDraft.markdown,
              localMarkdown: current.draft.markdown,
              cloudDraftMetadata: cloudMetadata,
              localDraftMetadata: currentMetadata,
              draftMetadataConflict: serverChangedMetadata && hasNewerMetadata,
              cloudRevision: savedDraft.revision,
              cloudUpdatedAt: savedDraft.updatedAt,
            }
          : undefined
        const nextDraft = {
          ...savedDraft,
          ...(hasNewerMetadata ? currentMetadata : undefined),
          markdown: hasNewerMarkdown ? current.draft.markdown : savedDraft.markdown,
        }
        const next = {
          ...current,
          draft: nextDraft,
          conflict: responseConflict,
          saving: false,
          message: responseConflict
            ? t('conflict.conflictDetected')
            : recoveryStored ? (task.refreshAssets ? t('drafts.saved') : undefined) : recoveryFailureMessage,
          baseMarkdown: savedDraft.markdown,
          baseDraftMetadata: cloudMetadata,
          baseRelativeId: savedDraft.relativeId,
          baseUpdatedAt: savedDraft.updatedAt,
        }
        return serverChangedMarkdown && !responseConflict
          ? appendMarkdownEditRequest(next, {
              id: createMarkdownEditRequestId(),
              documentKey: task.sessionKey,
              kind: 'replace-document',
              markdown: savedDraft.markdown,
              expectedMarkdown: task.markdown,
              source: 'server-response',
            })
          : next
      })

      if (task.refreshAssets) {
        void fetchDraftAssets(savedDraft.id, savedDraft.relativeId)
          .then((assets) => setState((current) => current.status === 'ready' && editorDocumentKeyRef.current === task.sessionKey
            ? { ...current, assets, message: current.message }
            : current))
          .catch(() => setState((current) => current.status === 'ready' && editorDocumentKeyRef.current === task.sessionKey
            ? { ...current, message: t('drafts.assetRefreshFailed') }
            : current))
      }

      if (submittedDraft.id !== savedDraft.id && savedDraft.id) {
        const mappingParam = task.previousRelativeId && task.previousRelativeId !== savedDraft.relativeId
          ? `&renamedFrom=${encodeURIComponent(task.previousRelativeId)}`
          : ''
        retainedDraftIdRef.current = savedDraft.id
        navigate(`/drafts/edit?draftId=${encodeURIComponent(savedDraft.id)}${mappingParam}`, { replace: true })
      }
      return savedDraft
    } catch (error) {
      if (sessionIsCurrent() && !(error instanceof RetryableDraftSaveError)) setState((current) => current.status === 'ready' && !current.conflict
        ? error instanceof ApiError && error.status === 404
          ? { ...current, saving: false, cloudDraftDeleted: true, message: t('drafts.cloudDraftDeleted') }
          : { ...current, saving: false, message: getUserFacingErrorMessage(error) }
        : current)
      throw error
    } finally {
      saveInFlightRef.current = false
    }
  }
  saveTaskRef.current = performDraftCloudSave
  coordinatorErrorRef.current = (error) => {
    if (error instanceof RetryableDraftSaveError) return true
    if (error instanceof ApiError && error.status === 409
      && typeof error.payload === 'object' && error.payload !== null
      && (error.payload as { code?: unknown }).code === 'DRAFT_BUSY') return true
    if (error instanceof ApiError && (error.status === 408 || error.status === 429 || error.status >= 500)) return true
    if (!(error instanceof ApiError)) return true
    return false
  }

  const save = () => {
    if (blockOperationDuringComposition()) return
    if (state.editRequests?.length || saveInFlightRef.current || operationInFlightRef.current || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || state.status !== 'ready' || state.committing || state.publishing || state.deleting || state.publishedCleanupPending) return
    if (!canSaveDraft) {
      setState({ ...state, message: t('drafts.relativeIdRequired') })
      return
    }
    const task = makeDraftCloudSaveTask(
      state.draft,
      markdownRef.current,
      editorDocumentKeyRef.current || draftDocumentKey(state.draft.id, temporaryDraftSessionId),
      temporaryDraftSessionId,
      localVersionRef.current,
      !state.draft.id || normalizedRelativeId !== state.baseDraftMetadata.relativeId,
      state.baseRelativeId || state.draft.relativeId,
    )
    void saveCoordinatorRef.current?.flush(task).catch(() => undefined)
  }

  const remove = () => {
    if (blockOperationDuringComposition()) return
    if (!state.draft.id || operationInFlightRef.current || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || saveInFlightRef.current || state.saving || state.committing || state.publishing || state.deleting || state.publishedCleanupPending) return
    operationInFlightRef.current = true
    const operationDraftId = state.draft.id
    const operationDocumentKey = editorDocumentKeyRef.current
    setState((current) => current.status === 'ready' && current.draft.id === operationDraftId ? { ...current, deleting: true } : current)
    void sendJson<{ deleted: boolean }>(`/drafts/${encodeURIComponent(operationDraftId)}`, 'DELETE', { expectedRevision: state.draft.revision, expectedGenerationId: state.draft.generationId })
      .then(() => {
        deleteEditorSnapshot(draftSnapshotScope(operationDraftId, temporaryDraftSessionId))
        if (activeDraftIdRef.current === operationDraftId && editorDocumentKeyRef.current === operationDocumentKey) navigate('/drafts')
      })
      .catch((error: unknown) => setState((current) => current.status === 'ready' && current.draft.id === operationDraftId
        ? { ...current, deleting: false, message: getUserFacingErrorMessage(error) }
        : current))
      .finally(() => { operationInFlightRef.current = false })
  }

  const publish = async () => {
    if (blockOperationDuringComposition()) return
    if (state.editRequests?.length || !state.draft.id || !canSaveDraft || operationInFlightRef.current || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy() || saveInFlightRef.current || state.saving || state.committing || state.publishing || state.deleting) return
    operationInFlightRef.current = true
    const operationDocumentKey = editorDocumentKeyRef.current
    const operationIsCurrent = () => editorDocumentKeyRef.current === operationDocumentKey
    const operationSessionId = temporaryDraftSessionId
    const recoveringPublish = Boolean(state.publishedCleanupPending)
    setState((current) => current.status === 'ready' && operationIsCurrent() ? { ...current, saving: true, publishing: true } : current)
    try {
      let draft = state.draft
      const dirty = state.draft.markdown !== state.baseMarkdown
        || !sameDraftMetadata(draftSnapshotMetadata(state.draft), state.baseDraftMetadata)
      if (!recoveringPublish && dirty) {
        const task = makeDraftCloudSaveTask(
          state.draft,
          markdownRef.current,
          operationDocumentKey,
          operationSessionId,
          localVersionRef.current,
          normalizedRelativeId !== state.baseDraftMetadata.relativeId,
          state.baseRelativeId || state.draft.relativeId,
        )
        draft = await saveCoordinatorRef.current!.flush(task)
      }
      if (!operationIsCurrent()) return
      const cloudDraftMetadata = draftSnapshotMetadata(draft)
      const errors = await validateMermaidMarkdown(draft.markdown)
      if (!operationIsCurrent()) return
      const current = stateRef.current
      const latestDraftMetadata = current.status === 'ready' ? draftSnapshotMetadata(current.draft) : cloudDraftMetadata
      if (markdownRef.current !== draft.markdown || !sameDraftMetadata(latestDraftMetadata, cloudDraftMetadata)) {
        setState((current) => current.status === 'ready' && operationIsCurrent()
          ? { ...current, saving: false, publishing: false, message: t('posts.mermaidPublishRetry') }
          : current)
        return
      }
      setMermaidErrors(errors)
      if (errors.length > 0) {
        setState((current) => current.status === 'ready' && operationIsCurrent()
          ? { ...current, saving: false, publishing: false, message: t('posts.mermaidPublishBlocked') }
          : current)
        return
      }
      const pendingKey = draftPublishStorageKey(draft.id, operationSessionId)
      const assetFingerprint = await createAssetFingerprint(state.assets)
      const operationBinding = await createPublishBinding({
        operationKind: 'draft',
        repository: `${state.publicConfig?.GITHUB_OWNER ?? ''}/${state.publicConfig?.GITHUB_REPO ?? ''}`,
        branch: state.publicConfig?.GITHUB_BRANCH ?? '',
        documentId: draft.id,
        generationId: draft.generationId,
        revision: draft.revision,
        relativeId: draft.relativeId,
        sourceRevision: draft.sourceRevision,
        markdown: draft.markdown,
        assetFingerprint,
      })
      let operation = pendingPublishOperationsRef.current.get(pendingKey)
      if (!operation || operation.revision !== draft.revision || operation.relativeId !== draft.relativeId
        || operation.generationId !== draft.generationId || operation.assetFingerprint !== assetFingerprint || operation.binding !== operationBinding) {
        const stored = getDraftPublishOperation(draft, operationSessionId, assetFingerprint, operationBinding)
        operation = { operationId: stored.operationId, revision: draft.revision, relativeId: draft.relativeId, generationId: draft.generationId, assetFingerprint, binding: operationBinding }
        pendingPublishOperationsRef.current.set(pendingKey, operation)
      }
      const response = await sendJson<PublishDraftResponse>('/drafts/publish', 'POST', {
        draftId: draft.id,
        expectedRevision: draft.revision,
        expectedGenerationId: draft.generationId,
        relativeId: draft.relativeId,
        assetFingerprint,
        operationBinding,
        operationId: operation.operationId,
      })
      if (response.cleanupPending) {
        setState((current) => current.status === 'ready' && operationIsCurrent()
          ? { ...current, saving: false, publishing: false, publishedCleanupPending: true, message: t('drafts.publishCleanupPending') }
          : current)
        return
      }
      pendingPublishOperationsRef.current.delete(pendingKey)
      clearDraftPublishOperation(draft.id, operationSessionId)
      deleteEditorSnapshot(draftSnapshotScope(draft.id, operationSessionId))
      const message = response.draftRetained
        ? `${t('drafts.published')}: ${response.commitSha} — ${t('drafts.publishedNewerDraftRetained')}`
        : `${t('drafts.published')}: ${response.commitSha}`
      if (operationIsCurrent()) navigate('/drafts', { state: { message } })
    } catch (error) {
      const sourceReview = error instanceof ApiError && error.status === 409 && typeof error.payload === 'object' && error.payload !== null
        ? (error.payload as { code?: unknown; sourceReview?: unknown }).code === 'SOURCE_REVISION_REQUIRED'
          ? (error.payload as { sourceReview?: unknown }).sourceReview
          : undefined
        : undefined
      if (typeof sourceReview === 'object' && sourceReview !== null
        && typeof (sourceReview as { relativeId?: unknown }).relativeId === 'string'
        && typeof (sourceReview as { markdown?: unknown }).markdown === 'string') {
        const review = sourceReview as { relativeId: string; markdown: string; sha?: string }
        setPublishConfirmationOpen(false)
        setState((current) => current.status === 'ready' && operationIsCurrent()
          ? { ...current, saving: false, publishing: false, legacySourceReview: review, message: t('drafts.legacySourceReviewRequired') }
          : current)
        return
      }
      const latestDraft = latestDraftFromConflict(error)
      if (latestDraft && operationIsCurrent()) {
        setPublishConfirmationOpen(false)
        applyDraftCloudConflict(latestDraft)
      }
      const unknownResult = !(error instanceof ApiError) || error.status === 408 || error.status === 429 || error.status >= 500
      setState((current) => current.status === 'ready' && operationIsCurrent()
        ? {
            ...current,
            saving: false,
            publishing: false,
            publishedCleanupPending: unknownResult ? true : false,
            message: unknownResult ? t('drafts.publishRetryPending') : getUserFacingErrorMessage(error),
          }
        : current)
    } finally {
      operationInFlightRef.current = false
    }
  }

  const requestPublish = () => {
    if (blockOperationDuringComposition() || state.editRequests?.length || !state.draft.id || !canSaveDraft
      || operationInFlightRef.current || assetOperationsInFlightRef.current || assetPanelRef.current?.isOperationBusy()
      || saveInFlightRef.current || state.saving || state.committing || state.publishing || state.deleting) return
    setState((current) => current.status === 'ready' ? { ...current, message: undefined } : current)
    setPublishConfirmationOpen(true)
  }

  const confirmLegacySourceBaseline = async () => {
    const current = stateRef.current
    if (current.status !== 'ready' || !current.legacySourceReview?.sha || !current.draft.id
      || current.editRequests?.length || saveInFlightRef.current || operationInFlightRef.current) return
    const review = current.legacySourceReview
    const operationDocumentKey = editorDocumentKeyRef.current
    operationInFlightRef.current = true
    setState((value) => value.status === 'ready' && editorDocumentKeyRef.current === operationDocumentKey
      ? { ...value, saving: true, committing: true, legacySourceReview: undefined, message: undefined }
      : value)
    try {
      const saved = await sendJson<DraftRecord>(`/drafts/${encodeURIComponent(current.draft.id)}`, 'PUT', {
        ...current.draft,
        sourceRelativeId: review.relativeId,
        sourceRevision: review.sha,
        markdown: current.draft.markdown,
        expectedRevision: current.draft.revision,
        expectedGenerationId: current.draft.generationId,
      })
      confirmedDraftBySessionRef.current.set(operationDocumentKey, saved)
      setState((value) => value.status === 'ready' && editorDocumentKeyRef.current === operationDocumentKey
        ? {
            ...value,
            draft: saved,
            baseMarkdown: saved.markdown,
            baseDraftMetadata: draftSnapshotMetadata(saved),
            baseRelativeId: saved.relativeId,
            baseUpdatedAt: saved.updatedAt,
            saving: false,
            committing: false,
            message: t('drafts.legacySourceBaselineSaved'),
          }
        : value)
    } catch (error) {
      setState((value) => value.status === 'ready' && editorDocumentKeyRef.current === operationDocumentKey
        ? { ...value, saving: false, committing: false, legacySourceReview: review, message: getUserFacingErrorMessage(error) }
        : value)
    } finally {
      operationInFlightRef.current = false
    }
  }

  const recoverDeletedDraftAsNew = () => {
    if (blockOperationDuringComposition() || !state.cloudDraftDeleted) return
    const relativeId = recoveredDraftRelativeId(state.draft.relativeId, state.drafts, state.postRelativeIds)
    const base = emptyDraft()
    const baseMetadata: DraftSnapshotMetadata = { relativeId, title: '' }
    localVersionRef.current += 1
    setState({
      ...state,
      draft: { ...state.draft, id: '', relativeId, revision: 0, updatedAt: new Date().toISOString() },
      baseMarkdown: base.markdown,
      baseDraftMetadata: baseMetadata,
      baseRelativeId: relativeId,
      baseUpdatedAt: undefined,
      cloudDraftDeleted: false,
      conflict: undefined,
      message: t('drafts.recoveredAsNew', { relativeId }),
    })
  }

  const hasPendingEditRequests = Boolean(state.editRequests?.length)
  const snapshotScope = state.draft.id ? draftSnapshotScope(state.draft.id, temporaryDraftSessionId) : ''
  const resolveConflictWithCloud = () => {
    if (blockOperationDuringComposition()) return
    const cloudDraftMetadata = state.conflict?.cloudDraftMetadata ?? state.baseDraftMetadata
    const expectedMarkdown = markdownRef.current
    const cloudMarkdown = state.conflict?.cloudMarkdown ?? state.draft.markdown
    const cloudRevision = state.conflict?.cloudRevision ?? state.draft.revision
    confirmedDraftBySessionRef.current.set(editorDocumentKeyRef.current, {
      ...state.draft,
      ...cloudDraftMetadata,
      markdown: cloudMarkdown,
      revision: cloudRevision,
      updatedAt: state.conflict?.cloudUpdatedAt ?? state.draft.updatedAt,
    })
    setState({
      ...state,
      draft: { ...state.draft, ...cloudDraftMetadata, markdown: cloudMarkdown, revision: cloudRevision },
      editRequests: [...(state.editRequests ?? []), { id: createMarkdownEditRequestId(), documentKey: editorDocumentKeyRef.current || draftDocumentKey(state.draft.id, temporaryDraftSessionId), kind: 'replace-document', markdown: cloudMarkdown, expectedMarkdown, source: 'conflict-resolution-cloud' }],
      conflict: undefined,
      message: undefined,
      baseMarkdown: cloudMarkdown,
      baseDraftMetadata: cloudDraftMetadata,
      baseRelativeId: cloudDraftMetadata.relativeId,
      baseUpdatedAt: state.conflict?.cloudUpdatedAt ?? state.baseUpdatedAt,
    })
  }
  const resolveConflictWithLocal = (markdown = state.conflict?.localMarkdown ?? state.draft.markdown, message = t('conflict.cloudBehindLocal')) => {
    if (blockOperationDuringComposition()) return
    const localDraftMetadata = draftSnapshotMetadata(state.draft)
    const cloudDraftMetadata = state.conflict?.cloudDraftMetadata ?? state.baseDraftMetadata
    const cloudMarkdown = state.conflict?.cloudMarkdown ?? state.baseMarkdown
    const cloudRevision = state.conflict?.cloudRevision ?? state.draft.revision
    confirmedDraftBySessionRef.current.set(editorDocumentKeyRef.current, {
      ...state.draft,
      ...cloudDraftMetadata,
      markdown: cloudMarkdown,
      revision: cloudRevision,
      updatedAt: state.conflict?.cloudUpdatedAt ?? state.draft.updatedAt,
    })
    let recoveryStored = true
    if (snapshotScope) {
      recoveryStored = writeEditorSnapshot({
        scope: snapshotScope,
        source: 'draft',
        markdown,
        baseMarkdown: cloudMarkdown,
        baseRevision: cloudRevision?.toString(),
        baseUpdatedAt: state.conflict?.cloudUpdatedAt ?? state.baseUpdatedAt,
        draftMetadata: localDraftMetadata,
        baseDraftMetadata: cloudDraftMetadata,
      })
    }
    const expectedMarkdown = markdownRef.current
    setState({
      ...state,
      draft: { ...state.draft, ...localDraftMetadata, markdown, revision: cloudRevision },
      editRequests: [...(state.editRequests ?? []), { id: createMarkdownEditRequestId(), documentKey: editorDocumentKeyRef.current || draftDocumentKey(state.draft.id, temporaryDraftSessionId), kind: 'replace-document', markdown, expectedMarkdown, source: 'conflict-resolution-local' }],
      conflict: undefined,
      message: recoveryStored ? message : recoveryFailureMessage,
      baseMarkdown: cloudMarkdown,
      baseDraftMetadata: cloudDraftMetadata,
      baseRelativeId: cloudDraftMetadata.relativeId,
      baseUpdatedAt: state.conflict?.cloudUpdatedAt ?? state.baseUpdatedAt,
    })
  }
  return (
    <ContentPresence fadeOnly>
    <section className={mergeClasses(styles.page, styles.editorWorkspacePage)}>
      {relativeIdValidationMessage ? (
        <section className={styles.pageBanner} role="alert" aria-live="polite">
          <Text weight="semibold">{t('drafts.relativeIdSaveBlocked')}</Text>
          <Text>{relativeIdValidationMessage}</Text>
          <Text>{t('drafts.relativeIdSaveGuidance')}</Text>
        </section>
      ) : null}
      {state.cloudDraftDeleted ? (
        <section className={styles.pageBanner} role="alert">
          <Text weight="semibold">{t('drafts.cloudDraftDeleted')}</Text>
          <Text>{t('drafts.recoveryNewPath', { relativeId: recoveredDraftRelativeId(state.draft.relativeId, state.drafts, state.postRelativeIds) })}</Text>
          <Button appearance="primary" onClick={recoverDeletedDraftAsNew}>{t('drafts.recoverDeletedAsNew')}</Button>
        </section>
      ) : null}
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
      {state.status === 'ready' && state.legacySourceReview ? (
        <Dialog open modalType="modal" onOpenChange={(_, data) => !data.open && setState((current) => current.status === 'ready' ? { ...current, legacySourceReview: undefined } : current)}>
          <DialogSurface className={localStyles.legacyReviewSurface}>
            <DialogBody>
              <DialogTitle>{t('drafts.legacySourceReviewTitle')}</DialogTitle>
              <DialogContent className={localStyles.legacyReviewContent}>
                <Text>{t('drafts.legacySourceReviewDescription', { relativeId: state.legacySourceReview.relativeId })}</Text>
                {legacyReviewHunks.filter((hunk) => hunk.type !== 'equal').length > 0 ? (
                  <div className={localStyles.legacyReviewHunks}>
                    {legacyReviewHunks.filter((hunk) => hunk.type !== 'equal').slice(0, 24).map((hunk) => (
                        <div className={localStyles.legacyReviewHunk} key={hunk.id}>
                          <div><Text weight="semibold">{t('drafts.legacySourceCurrent')}</Text><pre className={localStyles.legacyReviewCode}>{hunk.cloudLines.join('')}</pre></div>
                          <div><Text weight="semibold">{t('drafts.legacySourceDraft')}</Text><pre className={localStyles.legacyReviewCode}>{hunk.localLines.join('')}</pre></div>
                        </div>
                      ))}
                  </div>
                ) : <Text>{t('drafts.legacySourceNoDifferences')}</Text>}
                <Text>{t('drafts.legacySourceBaselineWarning')}</Text>
              </DialogContent>
              <DialogActions>
                <Button appearance="secondary" onClick={() => setState((current) => current.status === 'ready' ? { ...current, legacySourceReview: undefined } : current)}>{t('actions.cancel')}</Button>
                <Button appearance="primary" disabled={!state.legacySourceReview.sha || state.saving || state.committing} onClick={() => void confirmLegacySourceBaseline()}>
                  {t('drafts.confirmLegacySourceBaseline')}
                </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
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
            notice={state.message}
            onDismissNotice={() => setState((current) => current.status === 'ready' ? { ...current, message: undefined } : current)}
            mobilePrimaryAction={<Button appearance="primary" size="small" icon={<SaveRegular />} onClick={save} disabled={!canSaveDraft || hasPendingEditRequests || state.saving || state.committing || state.publishing || state.deleting || state.publishedCleanupPending || state.assetOperationsInFlight}>{state.saving ? t('actions.saving') : t('drafts.saveDraft')}</Button>}
            mobileMoreActions={[
              { id: 'publish', label: t(state.publishedCleanupPending ? 'drafts.retryPublish' : 'drafts.publishDraft'), disabled: !state.draft.id || !canSaveDraft || hasPendingEditRequests || state.saving || state.committing || state.publishing || state.deleting || state.assetOperationsInFlight || mermaidErrors.length > 0, onSelect: requestPublish },
              { id: 'delete', label: t('drafts.deleteDraft'), disabled: !state.draft.id || state.saving || state.committing || state.publishing || state.deleting || state.publishedCleanupPending || state.assetOperationsInFlight, onSelect: () => setDeleteConfirmationOpen(true) },
            ]}
            actions={<>
          <Button appearance="primary" icon={<PendingIcon pending={!publishConfirmationOpen && Boolean(state.saving)}><SaveRegular /></PendingIcon>} onClick={save} disabled={!canSaveDraft || hasPendingEditRequests || state.saving || state.committing || state.publishing || state.deleting || state.publishedCleanupPending || state.assetOperationsInFlight}>
            {t('drafts.saveDraft')}
          </Button>
          <Button icon={<PendingIcon pending={!publishConfirmationOpen && Boolean(state.publishing)}><RocketRegular /></PendingIcon>} onClick={requestPublish} disabled={!state.draft.id || !canSaveDraft || hasPendingEditRequests || state.saving || state.committing || state.publishing || state.deleting || state.assetOperationsInFlight || mermaidErrors.length > 0}>
            {t(state.publishedCleanupPending ? 'drafts.retryPublish' : 'drafts.publishDraft')}
          </Button>
          <DeleteDraftDialog open={deleteConfirmationOpen} onOpenChange={setDeleteConfirmationOpen} disabled={!state.draft.id || state.saving || state.committing || state.publishing || state.deleting || state.publishedCleanupPending || state.assetOperationsInFlight} onConfirm={remove} />
          <PublishDraftDialog
            open={publishConfirmationOpen}
            onOpenChange={setPublishConfirmationOpen}
            disabled={state.saving || state.committing || state.publishing || state.deleting || state.assetOperationsInFlight}
            title={state.draft.title}
            relativeId={state.draft.relativeId}
            targetPath={state.publicConfig ? buildPostPaths({ postsDir: state.publicConfig.POSTS_DIR, relativeId: state.draft.relativeId }).postPath : state.draft.relativeId}
            submitting={Boolean(state.publishing)}
            message={state.message}
            onConfirm={publish}
          />
          <ChangeIdNote />
            </>}
          />
        )}
        auxiliaryPanel={(controls) => (
          <ArticleAuxiliaryTabs
            selected={controls.selectedTab}
            onSelect={controls.onSelectTab}
            assets={(
              <div className={localStyles.auxiliaryPanel}>
        {assetPublicUrlDebug ? <DraftIdDebugPanel draft={state.draft} baseRelativeId={state.baseRelativeId} normalizedRelativeId={normalizedRelativeId} assets={state.assets} /> : null}
        <MarkdownAssetPanel
          ref={assetPanelRef}
          documentKey={editorDocumentKeyRef.current || draftDocumentKey(state.draft.id, temporaryDraftSessionId)}
          relativeId={state.draft.relativeId}
          draftId={state.draft.id}
          expectedGenerationId={state.draft.generationId}
          assetTargetType="draft"
          assets={state.assets}
          sourceAssets={state.sourceAssets}
          onAssetsChange={updateAssets}
          onDraftIdChange={(id, generationId) => {
            if (!state.draft.id && id) {
              const fromScope = draftSnapshotScope('', temporaryDraftSessionId)
              const migrated = migrateDraftSnapshotAfterIdAssignment(fromScope, draftSnapshotScope(id, temporaryDraftSessionId), recoverySnapshotRef)
              if (!migrated) showRecoverySaveFailure()
            }
            updateDraft({ id, ...(generationId ? { generationId } : {}) })
          }}
          onInsertMarkdown={insertMarkdown}
          onMarkdownPathReplace={replaceMarkdownPath}
          onSourceAssetDelete={deleteSourceAssetFromDraft}
          onOperationBusyChange={reportAssetOperationBusy}
          uploadDisabled={!canSaveDraft || Boolean(state.saving || state.committing || state.publishing || state.deleting || state.publishedCleanupPending || state.assetOperationsInFlight)}
          operationsDisabled={Boolean(state.saving || state.committing || state.publishing || state.deleting || state.publishedCleanupPending || state.assetOperationsInFlight)}
        />
              </div>
            )}
            properties={(
              <ArticlePropertiesPanel
                markdown={state.draft.markdown}
                relativeId={state.draft.relativeId}
                tagOptions={state.postIndex.tags ?? [...new Set(state.postIndex.posts.flatMap((post) => post.tags ?? []))]}
                categoryOptions={state.postIndex.categories ?? [...new Set(state.postIndex.posts.flatMap((post) => post.categories ?? []))]}
                timeZone={state.postIndex.site?.timezone}
                settledRequestId={state.settledPropertyRequestId}
                disabled={Boolean(state.saving || state.committing || state.publishing || state.deleting || state.publishedCleanupPending || state.assetOperationsInFlight)}
                onOpenYamlSource={controls.openSourceAtFrontMatter}
                onApply={(edits, values, changedKeys, relativeId) => {
                  let requestId: string | undefined
                  if (edits.length) {
                    requestId = createMarkdownEditRequestId()
                    const id = requestId
                    setState((current) => current.status === 'ready'
                      ? appendMarkdownEditRequest(current, {
                          id,
                          documentKey: editorDocumentKeyRef.current || draftDocumentKey(current.draft.id, temporaryDraftSessionId),
                          kind: 'replace-front-matter-properties',
                          edits,
                        })
                      : current)
                  }
                  updateDraft({ relativeId, ...(changedKeys.has('title') ? { title: values.title } : {}) })
                  return requestId
                }}
              />
            )}
          />
        )}
        markdown={state.draft.markdown}
        onChange={updateMarkdown}
        resolveResourceUrl={resolveResourceUrl}
        assets={state.assets}
        onAssetObjectUrlsChange={(assetObjectUrls) =>
          setState((current) => (current.status === 'ready' ? { ...current, assetObjectUrls } : current))
        }
        editRequest={state.editRequests?.[0]}
        onEditConsumed={(id) => {
          const request = state.editRequests?.find((item) => item.id === id)
          if (request?.kind === 'replace-document' && request.source === 'conflict-resolution-cloud' && snapshotScope) {
            deleteEditorSnapshot(snapshotScope)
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
              ? { ...consumeMarkdownEditRequest(current, request.id), draft: { ...current.draft, markdown: currentMarkdown }, settledPropertyRequestId: request.id, message: t('editor.structuredEditStale') }
              : current)
            return
          }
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
        readOnly={Boolean(state.publishing || state.committing || state.deleting || state.publishedCleanupPending)}
      />
    </section>
    </ContentPresence>
  )
}

function ChangeIdNote() {
  const styles = useStyles()
  const { t } = useTranslation()
  const note = t('drafts.changeIdNote')
  return <Text className={styles.changeIdNote} title={note} size={200}>{note}</Text>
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

function PublishDraftDialog({
  disabled,
  onConfirm,
  open,
  onOpenChange,
  title,
  relativeId,
  targetPath,
  submitting,
  message,
}: {
  disabled?: boolean
  onConfirm: () => void
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  relativeId: string
  targetPath: string
  submitting: boolean
  message?: string
}) {
  const localStyles = useStyles()
  const { t } = useTranslation()
  return (
    <Dialog open={open} modalType="modal" onOpenChange={(_, data) => !disabled && onOpenChange(data.open)}>
      <DialogSurface className={localStyles.publishSurface}>
        <DialogBody>
          <DialogTitle>{t('drafts.confirmPublishTitle')}</DialogTitle>
          <DialogContent className={localStyles.publishContent}>
            <Text>{t('drafts.confirmPublishDescription')}</Text>
            <div className={localStyles.publishDetails}>
              <Text block weight="semibold" className={localStyles.publishTitle}>{title.trim() || relativeId}</Text>
              <dl style={{ display: 'grid', gap: tokens.spacingVerticalS, margin: 0, minWidth: 0 }}>
                <div className={localStyles.publishDetail}><dt>{t('drafts.publishPostId')}</dt><dd>{relativeId}</dd></div>
                <div className={localStyles.publishDetail}><dt>{t('drafts.publishTargetPath')}</dt><dd>{targetPath}</dd></div>
              </dl>
            </div>
            {message && !submitting ? <Text className={localStyles.publishError} role="alert">{message}</Text> : null}
          </DialogContent>
          <DialogActions className={localStyles.publishActions}>
            <Button appearance="secondary" onClick={() => onOpenChange(false)} disabled={disabled}>{t('actions.cancel')}</Button>
            <Button appearance="primary" icon={<PendingIcon pending={submitting}><RocketRegular /></PendingIcon>} disabled={disabled} onClick={onConfirm}><span role={submitting ? 'status' : undefined}>{t(submitting ? 'actions.publishing' : 'drafts.publishDraft')}</span></Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
