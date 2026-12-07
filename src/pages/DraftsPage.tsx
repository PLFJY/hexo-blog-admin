import { RefreshMotion } from '../components/RefreshMotion'
import { useCachedPageState } from '../lib/pageCache'
import { getUserFacingErrorMessage } from '../lib/errorMessage'
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  createPresenceComponent,
  motionTokens,
  Select,
  Text,
  Title1,
  makeStyles,
  tokens,
} from '@fluentui/react-components'
import { DeleteRegular, DocumentEditRegular, ArrowClockwiseRegular } from '@fluentui/react-icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { ErrorState } from '../components/ErrorState'
import { ContentPresence } from '../components/ContentPresence'
import { LoadingState } from '../components/LoadingState'
import { PendingIcon } from '../components/PendingIcon'
import { readListViewContext, useListViewContext } from '../lib/listViewContext'
import { getJson, sendJson } from '../lib/apiClient'
import type { BatchDraftsResponse, DraftListResponse, DraftRecord } from '../shared/draftTypes'
import { extractFrontMatterTitle } from '../shared/frontMatter'
import { usePageStyles } from './pageStyles'

const useDraftStyles = makeStyles({
  pageHeader: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: tokens.spacingHorizontalM,
    minWidth: 0,
  },
  draftList: {
    display: 'grid',
    gap: tokens.spacingVerticalS,
    margin: 0,
    padding: 0,
    listStyleType: 'none',
  },
  draftItem: {
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr) auto',
    gap: tokens.spacingHorizontalM,
    alignItems: 'center',
    padding: tokens.spacingHorizontalM,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    transition: `border-color ${tokens.durationFaster} ${tokens.curveEasyEase}, background-color ${tokens.durationFaster} ${tokens.curveEasyEase}`,
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
    ':hover': {
      borderTopColor: tokens.colorNeutralStroke1Hover,
      borderRightColor: tokens.colorNeutralStroke1Hover,
      borderBottomColor: tokens.colorNeutralStroke1Hover,
      borderLeftColor: tokens.colorNeutralStroke1Hover,
      backgroundColor: tokens.colorNeutralBackground1Hover,
    },
  },
  draftMeta: {
    display: 'grid',
    justifyItems: 'start',
    minWidth: 0,
    width: '100%',
    textAlign: 'left',
  },
  draftOpenButton: {
    justifyContent: 'flex-start',
    minWidth: 0,
    width: '100%',
    minHeight: '100%',
    alignSelf: 'stretch',
    textAlign: 'left',
  },
  selectionCheckbox: { marginTop: tokens.spacingVerticalXS },
  bulkBar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: tokens.spacingHorizontalS,
    margin: `${tokens.spacingVerticalM} 0`,
    padding: tokens.spacingVerticalS,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  bulkCommands: { display: 'flex', alignItems: 'center' },
  toolbar: { display: 'grid', gap: tokens.spacingVerticalM },
  searchRow: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: tokens.spacingHorizontalM, alignItems: 'end', '@media (max-width: 560px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  select: { minWidth: '150px' },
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

const BatchCommandPresence = createPresenceComponent({
  enter: {
    keyframes: [{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'translateY(0)' }],
    duration: motionTokens.durationNormal,
    easing: motionTokens.curveDecelerateMid,
    fill: 'none',
  },
  exit: {
    keyframes: [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(-4px)' }],
    duration: motionTokens.durationFast,
    easing: motionTokens.curveAccelerateMid,
    fill: 'none',
  },
})

type DraftsState =
  | { status: 'loading' }
  | { status: 'ready'; drafts: DraftRecord[]; openingDraftId?: string; deletingDraftId?: string; batchDeleting?: boolean; selectedDraftIds: string[]; query: string; sort: 'updated' | 'title'; refreshing?: boolean; message?: string }
  | { status: 'error'; message: string }

export function DraftsPage() {
  const styles = usePageStyles()
  const draftStyles = useDraftStyles()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const routeMessage = typeof (location.state as { message?: unknown } | null)?.message === 'string'
    ? (location.state as { message: string }).message
    : undefined
  const [savedView] = useState(() => readListViewContext('drafts-list-context', { query: '', sort: 'updated' }).view)
  const [state, setState] = useCachedPageState<DraftsState>('DraftsPage', { status: 'loading' })
  const viewContext = useMemo(() => state.status === 'ready' ? { query: state.query, sort: state.sort } : null, [state])
  useListViewContext('drafts-list-context', viewContext)
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false)
  const requestSequence = useRef(0)

  const load = useCallback(() => {
    const requestId = ++requestSequence.current
    setState((current) => current.status === 'ready' ? { ...current, refreshing: true } : { status: 'loading' })
    void getJson<DraftListResponse>('/drafts')
      .then(({ drafts }) => setState((current) => {
        if (requestId !== requestSequence.current) return current
        return current.status === 'ready'
          ? { ...current, drafts, selectedDraftIds: current.selectedDraftIds.filter((id) => drafts.some((draft) => draft.id === id)), refreshing: false }
          : { status: 'ready', drafts, selectedDraftIds: [], query: savedView.query, sort: savedView.sort === 'title' ? 'title' : 'updated', message: routeMessage }
      }))
      .catch((error: unknown) => setState((current) => {
        if (requestId !== requestSequence.current) return current
        const message = getUserFacingErrorMessage(error)
        return current.status === 'ready' ? { ...current, refreshing: false, message } : { status: 'error', message }
      }))
  }, [routeMessage, savedView, setState])

  const visibleDrafts = useMemo(() => {
    if (state.status !== 'ready') return []
    const query = state.query.trim().toLocaleLowerCase()
    return state.drafts.filter((draft) => !query || [draft.relativeId, draft.title, extractFrontMatterTitle(draft.markdown)].some((value) => value.toLocaleLowerCase().includes(query)))
      .sort((left, right) => state.sort === 'title'
        ? (extractFrontMatterTitle(left.markdown) || left.relativeId).localeCompare(extractFrontMatterTitle(right.markdown) || right.relativeId)
        : right.updatedAt.localeCompare(left.updatedAt))
  }, [state])

  const openDraft = (draft: DraftRecord) => {
    if (state.status !== 'ready') return
    setState((current) => current.status === 'ready' ? { ...current, openingDraftId: draft.id } : current)
    navigate(`/drafts/edit?draftId=${encodeURIComponent(draft.id)}`)
  }

  const removeDraft = (draft: DraftRecord) => {
    if (state.status !== 'ready' || !draft.id) return
    setState((current) => current.status === 'ready' ? { ...current, deletingDraftId: draft.id } : current)
    void sendJson<{ deleted: boolean }>(`/drafts/${encodeURIComponent(draft.id)}`, 'DELETE', { expectedRevision: draft.revision, expectedGenerationId: draft.generationId })
      .then(() => {
        requestSequence.current += 1
        setState((current) =>
          current.status === 'ready'
            ? { ...current, drafts: current.drafts.filter((item) => item.id !== draft.id), selectedDraftIds: current.selectedDraftIds.filter((id) => id !== draft.id), deletingDraftId: undefined, message: t('drafts.cloudDraftDeleted') }
            : current,
        )
      })
      .catch((error: unknown) =>
        setState((current) =>
          current.status === 'ready'
            ? { ...current, deletingDraftId: undefined, message: getUserFacingErrorMessage(error) }
            : current,
        ),
      )
  }

  const toggleDraftSelection = (draft: DraftRecord) => {
    if (state.status !== 'ready' || state.batchDeleting) return
    const selected = new Set(state.selectedDraftIds)
    if (selected.has(draft.id)) selected.delete(draft.id)
    else selected.add(draft.id)
    setState((current) => current.status === 'ready' ? { ...current, selectedDraftIds: Array.from(selected) } : current)
  }

  const selectAllDrafts = () => {
    if (state.status !== 'ready' || state.batchDeleting) return
    const allSelected = visibleDrafts.length > 0 && visibleDrafts.every((draft) => state.selectedDraftIds.includes(draft.id))
    setState((current) => current.status === 'ready' ? { ...current, selectedDraftIds: allSelected ? current.selectedDraftIds.filter((id) => !visibleDrafts.some((draft) => draft.id === id)) : Array.from(new Set([...current.selectedDraftIds, ...visibleDrafts.map((draft) => draft.id)])) } : current)
  }

  const removeSelectedDrafts = () => {
    if (state.status !== 'ready' || state.selectedDraftIds.length === 0 || state.batchDeleting) return
    const drafts = state.drafts.filter((draft) => state.selectedDraftIds.includes(draft.id))
    setState((current) => current.status === 'ready' ? { ...current, batchDeleting: true, message: undefined } : current)
    void sendJson<BatchDraftsResponse>('/drafts/batch', 'POST', {
      drafts: drafts.map((draft) => ({ id: draft.id, expectedRevision: draft.revision, expectedGenerationId: draft.generationId })),
      action: 'delete',
    })
      .then((response) => {
        requestSequence.current += 1
        const deleted = new Set(response.draftIds)
        setState((current) => current.status === 'ready' ? { ...current, drafts: current.drafts.filter((draft) => !deleted.has(draft.id)), selectedDraftIds: [], batchDeleting: false, message: t('drafts.batchDeleteSuccess', { count: response.deleted }) } : current)
        setBatchConfirmOpen(false)
      })
      .catch((error: unknown) => setState((current) => current.status === 'ready' ? { ...current, batchDeleting: false, message: getUserFacingErrorMessage(error) } : current))
  }

  useEffect(() => {
    queueMicrotask(load)
  }, [load])

  if (state.status === 'loading') return <LoadingState />
  if (state.status === 'error') return <ErrorState message={state.message} onRetry={load} />

  return (
    <RefreshMotion revision={state.drafts}>
    <ContentPresence>
    <section className={styles.page}>
      <header className={draftStyles.pageHeader}>
        <Title1>{t('drafts.title')}</Title1>
        <Button appearance="primary" icon={<DocumentEditRegular />} onClick={() => navigate('/drafts/edit', { state: { newDraftSession: true } })}>{t('drafts.newDraft')}</Button>
      </header>
      <section className={styles.card}>
        <div className={draftStyles.toolbar}>
          <div className={draftStyles.searchRow}>
            <Field label={t('drafts.search')}>
              <Input aria-label={t('drafts.search')} value={state.query} onChange={(_, data) => setState((current) => current.status === 'ready' ? { ...current, query: data.value, selectedDraftIds: [] } : current)} />
            </Field>
            <div className={styles.row}>
              <Field label={t('drafts.sort')} className={draftStyles.select}>
                <Select value={state.sort} onChange={(_, data) => setState((current) => current.status === 'ready' ? { ...current, sort: data.value as 'updated' | 'title', selectedDraftIds: [] } : current)}>
                  <option value="updated">{t('drafts.sortUpdated')}</option>
                  <option value="title">{t('drafts.sortTitle')}</option>
                </Select>
              </Field>
              <Button style={{ alignSelf: 'end' }} onClick={load} disabled={state.refreshing || state.batchDeleting} aria-busy={Boolean(state.refreshing)} icon={<PendingIcon pending={Boolean(state.refreshing)}><ArrowClockwiseRegular /></PendingIcon>}>{t('drafts.refresh')}</Button>
            </div>
          </div>
          {state.message ? <Text role="status">{state.message}</Text> : null}
        </div>
        <div className={draftStyles.bulkBar}>
          <Checkbox checked={visibleDrafts.length > 0 && visibleDrafts.every((draft) => state.selectedDraftIds.includes(draft.id)) ? true : visibleDrafts.some((draft) => state.selectedDraftIds.includes(draft.id)) ? 'mixed' : false} disabled={visibleDrafts.length === 0 || state.batchDeleting} onChange={selectAllDrafts} label={t('drafts.selectAll')} />
          <Text>{t('drafts.selectedCount', { count: state.selectedDraftIds.length })}</Text>
          <BatchCommandPresence visible={state.selectedDraftIds.length > 0} unmountOnExit>
            <div className={draftStyles.bulkCommands} aria-hidden={state.selectedDraftIds.length === 0 || undefined} inert={state.selectedDraftIds.length === 0 || undefined}>
              <Button appearance="secondary" disabled={Boolean(state.batchDeleting)} icon={<DeleteRegular />} onClick={() => {
                setState((current) => current.status === 'ready' ? { ...current, message: undefined } : current)
                setBatchConfirmOpen(true)
              }}>{t('drafts.deleteSelected')}</Button>
            </div>
          </BatchCommandPresence>
        </div>
        <ul className={draftStyles.draftList}>
          {visibleDrafts.map((draft) => (
            <li className={draftStyles.draftItem} key={draft.id} data-refresh-key={`draft:${draft.id}`} data-refresh-version={draft.updatedAt}>
              <Checkbox className={draftStyles.selectionCheckbox} checked={state.selectedDraftIds.includes(draft.id)} onChange={() => toggleDraftSelection(draft)} aria-label={draft.relativeId || t('dashboard.untitledDraft')} />
              <Button
                appearance="subtle"
                className={draftStyles.draftOpenButton}
                icon={<PendingIcon pending={state.openingDraftId === draft.id}><DocumentEditRegular /></PendingIcon>}
                aria-busy={state.openingDraftId === draft.id}
                disabled={state.openingDraftId === draft.id || state.batchDeleting}
                onClick={() => openDraft(draft)}
              >
                <span className={draftStyles.draftMeta}>
                  <Text truncate>{extractFrontMatterTitle(draft.markdown) || draft.relativeId || t('dashboard.untitledDraft')}</Text>
                  <Text size={200} truncate>{draft.relativeId || '-'}</Text>
                </span>
              </Button>
              <DeleteDraftPopover
                disabled={!draft.id || state.deletingDraftId === draft.id || state.batchDeleting}
                busy={state.deletingDraftId === draft.id}
                onConfirm={() => removeDraft(draft)}
              />
            </li>
          ))}
        </ul>
        {visibleDrafts.length === 0 ? <Text>{state.drafts.length ? t('drafts.noResults') : t('states.empty')}</Text> : null}
      </section>
      <Dialog open={batchConfirmOpen} modalType="modal" onOpenChange={(_, data) => !state.batchDeleting && setBatchConfirmOpen(data.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{t('drafts.confirmBatchDeleteTitle')}</DialogTitle>
            <DialogContent>{t('drafts.confirmBatchDeleteDescription', { count: state.selectedDraftIds.length })}</DialogContent>
            {state.batchDeleting ? <DialogContent role="status">{t('actions.deleting')}</DialogContent> : state.message ? <DialogContent role="alert">{state.message}</DialogContent> : null}
            <DialogActions className={draftStyles.confirmActions}>
              <Button disabled={Boolean(state.batchDeleting)} onClick={() => setBatchConfirmOpen(false)}>{t('actions.cancel')}</Button>
              <Button disabled={Boolean(state.batchDeleting)} aria-busy={Boolean(state.batchDeleting)} appearance="primary" className={draftStyles.dangerPrimaryButton} icon={<PendingIcon pending={Boolean(state.batchDeleting)}><DeleteRegular /></PendingIcon>} onClick={removeSelectedDrafts}>{t('drafts.deleteSelected')}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </section>
    </ContentPresence>
    </RefreshMotion>
  )
}

function DeleteDraftPopover({ disabled, busy, onConfirm }: { disabled?: boolean; busy?: boolean; onConfirm: () => void }) {
  const { t } = useTranslation()
  const draftStyles = useDraftStyles()
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button appearance="subtle" icon={<PendingIcon pending={Boolean(busy)}><DeleteRegular /></PendingIcon>} aria-busy={Boolean(busy)} disabled={disabled} onClick={() => setOpen(true)} aria-label={t('drafts.deleteDraft')} title={t('drafts.deleteDraft')} />
      <Dialog open={open} modalType="modal" onOpenChange={(_, data) => !disabled && setOpen(data.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{t('drafts.confirmDeleteTitle')}</DialogTitle>
            <DialogContent>{t('drafts.confirmDeleteDescription')}</DialogContent>
            <DialogActions className={draftStyles.confirmActions}>
              <Button onClick={() => setOpen(false)}>{t('actions.cancel')}</Button>
              <Button appearance="primary" className={draftStyles.dangerPrimaryButton} icon={<DeleteRegular />} onClick={() => { setOpen(false); onConfirm() }}>{t('drafts.deleteDraft')}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  )
}
