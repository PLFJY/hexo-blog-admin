import { Body1, Button, Field, Input, Popover, PopoverSurface, PopoverTrigger, Text, Title1, makeStyles, tokens } from '@fluentui/react-components'
import { ArrowLeftRegular, DeleteRegular, RocketRegular, SaveRegular } from '@fluentui/react-icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router'
import { useAdminBackground } from '../app/AdminBackgroundContext'
import { ArticleMarkdownWorkspace } from '../components/ArticleMarkdownWorkspace'
import type { MarkdownEditRequest } from '../components/MarkdownEditor'
import { EditorConflictResolverDialog } from '../components/EditorConflictResolverDialog'
import { ErrorState } from '../components/ErrorState'
import { LoadingState } from '../components/LoadingState'
import type { MermaidRenderError } from '../components/MarkdownPreview'
import { MarkdownAssetPanel } from '../components/MarkdownAssetPanel'
import type { MarkdownAssetPanelHandle } from '../components/MarkdownAssetPanel'
import { decideEditorConflict } from '../lib/editorConflict'
import { deleteEditorSnapshot, readEditorSnapshot, writeEditorSnapshot } from '../lib/editorSnapshot'
import { getCachedAdminIndex, setCachedAdminIndex } from '../lib/indexCache'
import { getJson, sendJson } from '../lib/apiClient'
import { resolveMarkdownResourceUrl } from '../lib/markdownResource'
import { registerEditorSnapshotFlusher } from '../lib/editorRecovery'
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
      editRequest?: MarkdownEditRequest
      assetObjectUrls: Record<string, string>
      message?: string
      saving?: boolean
      committing?: boolean
      publishing?: boolean
      deleting?: boolean
      baseMarkdown: string
      baseRelativeId: string
      baseUpdatedAt?: string
      snapshotDisabled?: boolean
      conflict?: {
        legacy?: boolean
        cloudMarkdown: string
        localMarkdown: string
      }
    }
  | { status: 'error'; message: string }

export function DraftEditorPage() {
  const styles = usePageStyles()
  const localStyles = useStyles()
  const { t } = useTranslation()
  const { assetPublicUrlDebug } = useAdminBackground()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const draftId = params.get('draftId') ?? ''
  const activeDraftIdRef = useRef(draftId)
  activeDraftIdRef.current = draftId
  const renamedFrom = params.get('renamedFrom') ?? ''
  const [state, setState] = useState<State>({ status: 'loading' })
  const [mermaidErrors, setMermaidErrors] = useState<MermaidRenderError[]>([])
  const [mermaidRenderErrors, setMermaidRenderErrors] = useState<MermaidRenderError[]>([])
  const markdownRef = useRef('')
  const pollTimer = useRef<number | undefined>(undefined)
  const assetPanelRef = useRef<MarkdownAssetPanelHandle>(null)
  const retainedDraftIdRef = useRef('')
  const editorDocumentKeyRef = useRef('')
  const saveInFlightRef = useRef(false)
  const operationInFlightRef = useRef(false)
  const recoverySnapshotRef = useRef<Parameters<typeof writeEditorSnapshot>[0] | null>(null)
  markdownRef.current = state.status === 'ready' ? state.draft.markdown : ''
  recoverySnapshotRef.current = state.status === 'ready' && !state.snapshotDisabled && !state.conflict
    ? {
        scope: `draft:${state.draft.id || 'new'}`,
        source: 'draft',
        markdown: state.draft.markdown,
        baseMarkdown: state.baseMarkdown,
        baseUpdatedAt: state.baseUpdatedAt,
      }
    : null

  const flushRecoverySnapshot = useCallback(() => {
    const snapshot = recoverySnapshotRef.current
    if (!snapshot) return
    if (snapshot.markdown === snapshot.baseMarkdown) deleteEditorSnapshot(snapshot.scope)
    else writeEditorSnapshot(snapshot)
  }, [])

  useEffect(() => registerEditorSnapshotFlusher(flushRecoverySnapshot), [flushRecoverySnapshot])

  useEffect(() => {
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
          const snapshotScope = `draft:${draft.id || 'new'}`
          const snapshot = readEditorSnapshot(snapshotScope)
          let nextDraft = draft
          let message: string | undefined
          let baseMarkdown = draft.markdown
          let conflict: Extract<State, { status: 'ready' }>['conflict']
          if (!draft.id && snapshot.kind === 'v2' && snapshot.snapshot.source === 'draft') {
            nextDraft = { ...draft, markdown: snapshot.snapshot.markdown }
            baseMarkdown = snapshot.snapshot.baseMarkdown
            message = t('conflict.safeLocalRestored')
          } else {
            const decision = decideEditorConflict({ cloudMarkdown: draft.markdown, snapshot })
            if (decision.kind === 'use-cloud') {
              deleteEditorSnapshot(snapshotScope)
              if (decision.reason === 'local-behind-cloud') message = t('conflict.localBehindCloud')
            } else if (decision.kind === 'use-local') {
              nextDraft = { ...draft, markdown: decision.localMarkdown }
              message = t('conflict.safeLocalRestored')
            } else if (decision.kind === 'legacy-snapshot') {
              conflict = { legacy: true, cloudMarkdown: draft.markdown, localMarkdown: decision.localMarkdown }
              message = t('conflict.legacySnapshotDescription')
            } else {
              conflict = { cloudMarkdown: decision.cloudMarkdown, localMarkdown: decision.localMarkdown }
              message = t('conflict.conflictDetected')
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
            baseRelativeId: renamedFrom || draft.relativeId,
            baseUpdatedAt: draft.updatedAt,
            conflict,
          })
          editorDocumentKeyRef.current = draft.id ? `draft:${draft.id}` : `draft:${draft.relativeId || 'new'}`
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
      flushRecoverySnapshot()
    }
  }, [draftId, flushRecoverySnapshot, renamedFrom])

  useEffect(() => {
    if (state.status !== 'ready' || state.snapshotDisabled || state.conflict) return
    const scope = `draft:${state.draft.id || 'new'}`
    if (state.draft.markdown === state.baseMarkdown) {
      deleteEditorSnapshot(scope)
      return
    }
    const timer = window.setTimeout(() => writeEditorSnapshot({
      scope,
      source: 'draft',
      markdown: state.draft.markdown,
      baseMarkdown: state.baseMarkdown,
      baseUpdatedAt: state.baseUpdatedAt,
    }), 400)
    return () => window.clearTimeout(timer)
  }, [state])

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
    setState((current) => (current.status === 'ready' && !current.committing && !current.publishing && !current.deleting ? { ...current, draft: { ...current.draft, ...patch } } : current))
  const updateAssets = (assets: DraftAsset[]) =>
    setState((current) => {
      if (current.status !== 'ready' || current.committing || current.publishing || current.deleting) return current
      const draftId = current.draft.id || assets.find((asset) => asset.draftId)?.draftId || ''
      return { ...current, draft: draftId ? { ...current.draft, id: draftId } : current.draft, assets }
    })
  const normalizedRelativeId = normalizeRelativeId(state.draft.relativeId)
  const duplicateDraft = state.drafts.some((draft) => draft.id !== state.draft.id && draft.relativeId === normalizedRelativeId)
  const duplicatePost = state.postRelativeIds.includes(normalizedRelativeId) && state.draft.sourceRelativeId !== normalizedRelativeId
  const canSaveDraft = isValidRelativeId(state.draft.relativeId) && !duplicateDraft && !duplicatePost
  const insertMarkdown = (text: string) => setState((current) => (current.status === 'ready' && !current.committing && !current.publishing && !current.deleting ? { ...current, editRequest: { id: Date.now(), kind: 'insert', text } } : current))
  const replaceMarkdownPath = (oldPath: string, newPath: string, oldFilename?: string, newFilename?: string) => {
    if (operationInFlightRef.current || state.committing || state.publishing || state.deleting) return
    const replacements = createMarkdownAssetReplacements(oldPath, newPath, oldFilename, newFilename)
    setState((current) =>
      current.status === 'ready'
        ? {
            ...current,
            draft: { ...current.draft, markdown: applyMarkdownTextReplacements(current.draft.markdown, replacements) },
            editRequest: { id: Date.now(), kind: 'replace-all', replacements },
          }
        : current,
    )
  }
  const deleteSourceAssetFromDraft = (asset: PostAsset) => {
    if (operationInFlightRef.current || saveInFlightRef.current || state.status !== 'ready' || state.committing || state.publishing || state.deleting) return
    operationInFlightRef.current = true
    const operationDocumentKey = editorDocumentKeyRef.current
    const operationDraft = state.draft
    const operationScope = `draft:${operationDraft.id || 'new'}`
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
        const snapshot = {
          scope: operationScope,
          source: 'draft' as const,
          markdown: savedDraft.markdown,
          baseMarkdown: operationDraft.id ? savedDraft.markdown : state.baseMarkdown,
          baseUpdatedAt: operationDraft.id ? savedDraft.updatedAt : state.baseUpdatedAt,
        }
        if (savedDraft.id) deleteEditorSnapshot(operationScope)
        else writeEditorSnapshot(snapshot)
        setState((current) => current.status === 'ready' && editorDocumentKeyRef.current === operationDocumentKey && current.draft.id === operationDraft.id
          ? {
              ...current,
              draft: savedDraft,
              sourceAssets: current.sourceAssets.filter((item) => item.repoPath !== asset.repoPath),
              saving: false,
              committing: false,
              message: t('assets.deleteCommitSuccess', { commitSha: response.commitSha }),
              baseMarkdown: operationDraft.id ? savedDraft.markdown : current.baseMarkdown,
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
    if (saveInFlightRef.current || operationInFlightRef.current || state.status !== 'ready' || state.committing || state.publishing || state.deleting) return
    if (!canSaveDraft) {
      setState({ ...state, message: t('drafts.relativeIdRequired') })
      return
    }
    const method = state.draft.id ? 'PUT' : 'POST'
    const path = state.draft.id ? `/drafts/${encodeURIComponent(state.draft.id)}` : '/drafts'
    const previousSnapshotScope = `draft:${state.draft.id || 'new'}`
    const documentKey = editorDocumentKeyRef.current
    const submittedMarkdown = markdownRef.current
    const previousRelativeId = state.baseRelativeId || state.draft.relativeId
    saveInFlightRef.current = true
    setState((current) => current.status === 'ready' ? { ...current, saving: true } : current)
    void sendJson<DraftRecord>(path, method, { ...state.draft, markdown: submittedMarkdown, relativeId: normalizedRelativeId })
      .then(async (draft) => {
        const assets = await fetchDraftAssets(draft.id, draft.relativeId)
        saveInFlightRef.current = false
        if (editorDocumentKeyRef.current !== documentKey) return
        const latestMarkdown = markdownRef.current
        if (latestMarkdown === submittedMarkdown) {
          deleteEditorSnapshot(previousSnapshotScope)
          deleteEditorSnapshot(`draft:${draft.id}`)
        } else {
          writeEditorSnapshot({
            scope: `draft:${draft.id}`,
            source: 'draft',
            markdown: latestMarkdown,
            baseMarkdown: draft.markdown,
            baseUpdatedAt: draft.updatedAt,
          })
          if (previousSnapshotScope !== `draft:${draft.id}`) deleteEditorSnapshot(previousSnapshotScope)
        }
        recoverySnapshotRef.current = {
          scope: `draft:${draft.id}`,
          source: 'draft',
          markdown: latestMarkdown === submittedMarkdown ? draft.markdown : latestMarkdown,
          baseMarkdown: draft.markdown,
          baseUpdatedAt: draft.updatedAt,
        }
        setState((current) => {
          if (current.status !== 'ready' || editorDocumentKeyRef.current !== documentKey) return current
          const hasNewerMarkdown = current.draft.markdown !== submittedMarkdown
          return {
            ...current,
            draft: { ...draft, markdown: hasNewerMarkdown ? current.draft.markdown : draft.markdown },
            saving: false,
            message: t('drafts.saved'),
            assets,
            baseMarkdown: draft.markdown,
            baseRelativeId: draft.relativeId,
            baseUpdatedAt: draft.updatedAt,
          }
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
    if (!state.draft.id || operationInFlightRef.current || saveInFlightRef.current || state.saving || state.committing || state.publishing || state.deleting) return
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
    if (!state.draft.id || !canSaveDraft || operationInFlightRef.current || saveInFlightRef.current || state.saving || state.committing || state.publishing || state.deleting) return
    operationInFlightRef.current = true
    const operationDraftId = state.draft.id
    const operationDocumentKey = editorDocumentKeyRef.current
    const operationRouteDraftId = draftId
    const submittedDraft = state.draft
    const submittedRelativeId = normalizedRelativeId
    setState((current) => current.status === 'ready' && current.draft.id === operationDraftId ? { ...current, saving: true, publishing: true } : current)
    try {
      const draft = await sendJson<DraftRecord>(`/drafts/${encodeURIComponent(operationDraftId)}`, 'PUT', {
        ...submittedDraft,
        relativeId: submittedRelativeId,
      })
      if (activeDraftIdRef.current !== operationRouteDraftId || editorDocumentKeyRef.current !== operationDocumentKey) return
      setState((current) => current.status === 'ready' && current.draft.id === operationDraftId
        ? { ...current, draft: { ...draft, markdown: current.draft.markdown }, baseMarkdown: draft.markdown, baseRelativeId: draft.relativeId, baseUpdatedAt: draft.updatedAt }
        : current)
      const errors = await validateMermaidMarkdown(draft.markdown)
      if (activeDraftIdRef.current !== operationRouteDraftId || editorDocumentKeyRef.current !== operationDocumentKey) return
      if (markdownRef.current !== submittedDraft.markdown || draft.markdown !== submittedDraft.markdown) {
        setState((current) => current.status === 'ready' && current.draft.id === operationDraftId
          ? { ...current, saving: false, publishing: false, message: t('posts.mermaidPublishRetry') }
          : current)
        return
      }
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
  const snapshotScope = state.draft.id ? `draft:${state.draft.id}` : ''
  const resolveConflictWithCloud = () => {
    if (snapshotScope) deleteEditorSnapshot(snapshotScope)
    setState({ ...state, draft: { ...state.draft, markdown: state.conflict?.cloudMarkdown ?? state.draft.markdown }, conflict: undefined, message: undefined, baseMarkdown: state.conflict?.cloudMarkdown ?? state.baseMarkdown })
  }
  const resolveConflictWithLocal = (markdown = state.conflict?.localMarkdown ?? state.draft.markdown, message = t('conflict.cloudBehindLocal')) => {
    if (snapshotScope) {
      writeEditorSnapshot({
        scope: snapshotScope,
        source: 'draft',
        markdown,
        baseMarkdown: state.conflict?.cloudMarkdown ?? state.baseMarkdown,
        baseUpdatedAt: state.baseUpdatedAt,
      })
    }
    setState({ ...state, draft: { ...state.draft, markdown }, conflict: undefined, message, baseMarkdown: state.conflict?.cloudMarkdown ?? state.baseMarkdown })
  }
  return (
    <section className={styles.page}>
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
          onUseCloud={resolveConflictWithCloud}
          onUseLocal={() => resolveConflictWithLocal(state.conflict?.localMarkdown, state.conflict?.legacy ? t('conflict.legacySnapshotDescription') : t('conflict.cloudBehindLocal'))}
          onApplyMerged={(markdown) => resolveConflictWithLocal(markdown, t('conflict.safeLocalRestored'))}
        />
      ) : null}
      <header className={styles.header}>
        <div>
          <Button appearance="subtle" icon={<ArrowLeftRegular />} onClick={() => navigate('/drafts')}>
            {t('actions.back')}
          </Button>
        </div>
        <Title1>{state.draft.id ? state.draft.relativeId : t('drafts.newDraft')}</Title1>
        <Body1>{t('drafts.description')}</Body1>
        <Text>{t('drafts.localCloudDraftNote')}</Text>
      </header>
      <section className={styles.card}>
        <div className={styles.row}>
          <Button appearance="primary" icon={<SaveRegular />} onClick={save} disabled={!canSaveDraft || state.saving || state.committing || state.publishing || state.deleting}>
            {state.saving ? t('actions.saving') : t('drafts.saveDraft')}
          </Button>
          <Button icon={<RocketRegular />} onClick={publish} disabled={!state.draft.id || !canSaveDraft || state.saving || state.committing || state.publishing || state.deleting || mermaidErrors.length > 0}>
            {state.publishing ? t('actions.publishing') : t('drafts.publishDraft')}
          </Button>
          <DeleteDraftPopover disabled={!state.draft.id || state.saving || state.committing || state.publishing || state.deleting} onConfirm={remove} />
          <ChangeIdNote />
        </div>
        {showStatusPanel ? (
          <section className={localStyles.statusPanel}>
            <div className={localStyles.statusPanelHeader}>
              <Text weight="semibold">{t('drafts.statusPanelTitle')}</Text>
            </div>
            {state.message ? <Text>{state.message}</Text> : null}
          </section>
        ) : null}
        {assetPublicUrlDebug ? <DraftIdDebugPanel draft={state.draft} baseRelativeId={state.baseRelativeId} normalizedRelativeId={normalizedRelativeId} assets={state.assets} /> : null}
        <Field
          label={t('drafts.relativeIdLabel')}
          validationState={!canSaveDraft ? 'error' : undefined}
          validationMessage={!isValidRelativeId(state.draft.relativeId) ? t('drafts.relativeIdRequired') : duplicateDraft ? t('drafts.relativeIdDuplicateDraft') : duplicatePost ? t('drafts.relativeIdDuplicatePost') : undefined}
        >
          <Input value={state.draft.relativeId} onChange={(_, data) => updateDraft({ relativeId: data.value })} placeholder="ap-csa/00-about-ap-csa" />
        </Field>
        <MarkdownAssetPanel
          ref={assetPanelRef}
          documentKey={editorDocumentKeyRef.current || state.draft.id || state.baseRelativeId || 'draft:new'}
          relativeId={state.draft.relativeId}
          draftId={state.draft.id}
          assets={state.assets}
          sourceAssets={state.sourceAssets}
          onAssetsChange={updateAssets}
          onDraftIdChange={(id) => updateDraft({ id })}
          onInsertMarkdown={insertMarkdown}
          onMarkdownPathReplace={replaceMarkdownPath}
          onSourceAssetDelete={deleteSourceAssetFromDraft}
          uploadDisabled={!canSaveDraft || Boolean(state.committing || state.publishing || state.deleting)}
        />
        <Field label={t('drafts.markdownLabel')}>
          <ArticleMarkdownWorkspace
            markdown={state.draft.markdown}
            onChange={(markdown) => updateDraft({ markdown })}
            resolveResourceUrl={resolveResourceUrl}
            assets={state.assets}
            onAssetObjectUrlsChange={(assetObjectUrls) =>
              setState((current) => (current.status === 'ready' ? { ...current, assetObjectUrls } : current))
            }
            editRequest={state.editRequest}
            onEditConsumed={(id) =>
              setState((current) => (current.status === 'ready' && current.editRequest?.id === id ? { ...current, editRequest: undefined } : current))
            }
            onPasteImages={(files) => { if (!state.committing && !state.publishing && !state.deleting) void assetPanelRef.current?.handleIncomingImageFiles(files, 'paste') }}
            onSaveShortcut={save}
            onMermaidRenderErrorsChange={setMermaidRenderErrors}
            onMermaidValidationErrorsChange={setMermaidErrors}
            documentKey={editorDocumentKeyRef.current || state.draft.id || state.baseRelativeId || 'draft:new'}
            readOnly={Boolean(state.publishing || state.committing || state.deleting)}
          />
        </Field>
      </section>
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

function DeleteDraftPopover({ disabled, onConfirm }: { disabled?: boolean; onConfirm: () => void }) {
  const localStyles = useStyles()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  return (
    <Popover open={open} onOpenChange={(_, data) => setOpen(data.open)}>
      <PopoverTrigger disableButtonEnhancement>
        <Button appearance="primary" className={localStyles.dangerPrimaryButton} icon={<DeleteRegular />} disabled={disabled}>
          {t('drafts.deleteDraft')}
        </Button>
      </PopoverTrigger>
      <PopoverSurface className={localStyles.confirmSurface}>
        <Text weight="semibold">{t('drafts.confirmDeleteTitle')}</Text>
        <Text>{t('drafts.confirmDeleteDescription')}</Text>
        <div className={localStyles.confirmActions}>
          <Button appearance="secondary" onClick={() => setOpen(false)} disabled={disabled}>{t('actions.close')}</Button>
          <Button
            appearance="primary"
            className={localStyles.dangerPrimaryButton}
            icon={<DeleteRegular />}
            disabled={disabled}
            onClick={() => {
              setOpen(false)
              onConfirm()
            }}
          >
            {t('drafts.deleteDraft')}
          </Button>
        </div>
      </PopoverSurface>
    </Popover>
  )
}
