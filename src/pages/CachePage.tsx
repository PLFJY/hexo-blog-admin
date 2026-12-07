import { RefreshMotion } from '../components/RefreshMotion'
import { useCachedPageState } from '../lib/pageCache'
import { getUserFacingErrorMessage } from '../lib/errorMessage'
import {
  Body1,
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
  Text,
  Title1,
  Title3,
  makeStyles,
  tokens,
} from '@fluentui/react-components'
import { ArrowClockwiseRegular, DeleteRegular, OpenRegular, SearchRegular } from '@fluentui/react-icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ErrorState } from '../components/ErrorState'
import { ContentPresence } from '../components/ContentPresence'
import { LoadingState } from '../components/LoadingState'
import { PendingIcon } from '../components/PendingIcon'
import { buildApiUrl, getJson, sendJson } from '../lib/apiClient'
import type { AssetCacheListResponse, DeleteAssetCacheResponse } from '../shared/assetTypes'
import { usePageStyles } from './pageStyles'

const useStyles = makeStyles({
  controls: { display: 'grid', gap: tokens.spacingVerticalM },
  searchRow: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: tokens.spacingHorizontalM, alignItems: 'end', '@media (max-width: 560px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  selectedRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: tokens.spacingHorizontalS },
  groupList: { display: 'grid', gap: tokens.spacingVerticalM },
  group: { display: 'grid', gap: tokens.spacingVerticalS, minWidth: 0 },
  groupHeader: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: tokens.spacingHorizontalS, minWidth: 0 },
  assetList: { display: 'grid', gap: tokens.spacingVerticalXS, margin: 0, padding: 0, listStyleType: 'none' },
  assetItem: { display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr) auto auto', gap: tokens.spacingHorizontalS, alignItems: 'center', minWidth: 0, padding: `${tokens.spacingVerticalXS} 0`, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, '@media (max-width: 600px)': { gridTemplateColumns: 'auto minmax(0, 1fr) auto' } },
  assetName: { display: 'grid', minWidth: 0, gap: '2px' },
  muted: { color: tokens.colorNeutralForeground3, overflowWrap: 'anywhere' },
  confirmActions: { display: 'flex', justifyContent: 'flex-end', gap: tokens.spacingHorizontalS },
  deleteButton: { color: tokens.colorNeutralForegroundOnBrand, backgroundColor: tokens.colorPaletteRedBackground3, ':hover': { color: tokens.colorNeutralForegroundOnBrand, backgroundColor: tokens.colorPaletteRedForeground1 }, ':disabled': { backgroundColor: tokens.colorNeutralBackgroundDisabled, color: tokens.colorNeutralForegroundDisabled, borderTopColor: tokens.colorNeutralStrokeDisabled, borderRightColor: tokens.colorNeutralStrokeDisabled, borderBottomColor: tokens.colorNeutralStrokeDisabled, borderLeftColor: tokens.colorNeutralStrokeDisabled } },
})

const formatSize = (size: number) => {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

type State =
  | { status: 'loading' }
  | { status: 'ready'; data: AssetCacheListResponse; selectedKeys: string[]; query: string; refreshing?: boolean; deleting?: boolean; message?: string }
  | { status: 'error'; message: string }

export function CachePage() {
  const pageStyles = usePageStyles()
  const styles = useStyles()
  const { t } = useTranslation()
  const [state, setState] = useCachedPageState<State>('CachePage', { status: 'loading' })
  const [confirmOpen, setConfirmOpen] = useState(false)
  const requestSequence = useRef(0)

  const load = useCallback(() => {
    const requestId = ++requestSequence.current
    setState((current) => current.status === 'ready' ? { ...current, refreshing: true } : { status: 'loading' })
    void getJson<AssetCacheListResponse>('/assets/cache')
      .then((data) => setState((current) => {
        if (requestId !== requestSequence.current) return current
        const keys = new Set(data.groups.flatMap((group) => group.assets.map((asset) => asset.key)))
        return current.status === 'ready'
          ? { ...current, data, selectedKeys: current.selectedKeys.filter((key) => keys.has(key)), refreshing: false }
          : { status: 'ready', data, selectedKeys: [], query: '' }
      }))
      .catch((error: unknown) => setState((current) => {
        if (requestId !== requestSequence.current) return current
        const message = getUserFacingErrorMessage(error)
        return current.status === 'ready' ? { ...current, refreshing: false, message } : { status: 'error', message }
      }))
  }, [setState])

  useEffect(() => { queueMicrotask(load) }, [load])

  const visibleGroups = useMemo(() => {
    if (state.status !== 'ready') return []
    const query = state.query.trim().toLocaleLowerCase()
    return state.data.groups.flatMap((group) => {
      const groupMatches = !query || group.relativeId.toLocaleLowerCase().includes(query)
      const assets = group.assets.filter((asset) => groupMatches || [asset.filename, asset.markdownPath, asset.finalRepoPath].some((value) => value.toLocaleLowerCase().includes(query)))
      return assets.length ? [{ group, assets }] : []
    })
  }, [state])

  if (state.status === 'loading') return <LoadingState />
  if (state.status === 'error') return <ErrorState message={state.message} onRetry={load} />

  const visibleKeys = visibleGroups.flatMap(({ assets }) => assets.map((asset) => asset.key))
  const allVisibleSelected = visibleKeys.length > 0 && visibleKeys.every((key) => state.selectedKeys.includes(key))
  const selectedKeys = [...state.selectedKeys]

  const updateQuery = (query: string) => setState((current) => current.status === 'ready' ? { ...current, query, selectedKeys: [] } : current)
  const toggle = (key: string) => setState((current) => {
    if (current.status !== 'ready' || current.deleting) return current
    return { ...current, selectedKeys: current.selectedKeys.includes(key) ? current.selectedKeys.filter((item) => item !== key) : [...current.selectedKeys, key] }
  })
  const toggleAllVisible = () => setState((current) => {
    if (current.status !== 'ready' || current.deleting) return current
    const allSelected = visibleKeys.length > 0 && visibleKeys.every((key) => current.selectedKeys.includes(key))
    return { ...current, selectedKeys: allSelected ? current.selectedKeys.filter((key) => !visibleKeys.includes(key)) : Array.from(new Set([...current.selectedKeys, ...visibleKeys])) }
  })

  const removeSelected = () => {
    if (selectedKeys.length === 0) return
    setState((current) => current.status === 'ready' ? { ...current, deleting: true, message: undefined } : current)
    void sendJson<DeleteAssetCacheResponse>('/assets/cache', 'DELETE', { keys: selectedKeys })
      .then((response) => {
        setState((current) => current.status === 'ready' ? {
          ...current,
          deleting: false,
          selectedKeys: [],
          message: t('cache.deleteSuccess', { count: response.deleted }),
        } : current)
        setConfirmOpen(false)
        load()
      })
      .catch((error: unknown) => setState((current) => current.status === 'ready' ? {
        ...current,
        deleting: false,
        message: getUserFacingErrorMessage(error),
      } : current))
  }

  const openPreview = (key: string) => window.open(buildApiUrl(`/assets/blob?key=${encodeURIComponent(key)}`), '_blank', 'noopener,noreferrer')

  return (
    <RefreshMotion revision={state.data}>
    <ContentPresence>
    <section className={pageStyles.page}>
      <header className={pageStyles.header}>
        <Title1>{t('cache.title')}</Title1>
        <Body1>{t('cache.description')}</Body1>
      </header>
      <section className={pageStyles.card}>
        <div className={styles.controls}>
          <div className={styles.searchRow}>
            <Field label={t('cache.search')}>
              <Input aria-label={t('cache.search')} contentBefore={<SearchRegular />} value={state.query} onChange={(_, data) => updateQuery(data.value)} />
            </Field>
            <Button onClick={load} disabled={state.refreshing || state.deleting} aria-busy={Boolean(state.refreshing)} icon={<PendingIcon pending={Boolean(state.refreshing)}><ArrowClockwiseRegular /></PendingIcon>}>{t('cache.refresh')}</Button>
          </div>
          <div className={styles.selectedRow}>
            <Checkbox checked={allVisibleSelected} disabled={visibleKeys.length === 0 || state.deleting} onChange={toggleAllVisible} label={t('cache.selectAll')} />
            <Text>{t('cache.selectedCount', { count: state.selectedKeys.length })}</Text>
            {state.selectedKeys.length > 0 ? <Button appearance="subtle" disabled={Boolean(state.deleting)} onClick={() => setState((current) => current.status === 'ready' ? { ...current, selectedKeys: [] } : current)}>{t('cache.clearSelection')}</Button> : null}
            {state.selectedKeys.length > 0 ? <Button appearance="primary" className={styles.deleteButton} icon={<DeleteRegular />} disabled={Boolean(state.deleting)} onClick={() => {
              setState((current) => current.status === 'ready' ? { ...current, message: undefined } : current)
              setConfirmOpen(true)
            }}>
              {t('cache.deleteSelected', { count: state.selectedKeys.length })}
            </Button> : null}
          </div>
        </div>
        {state.message ? <Text role="status">{state.message}</Text> : null}
        {visibleGroups.length === 0 ? <Text className={styles.muted}>{state.data.groups.length ? t('cache.noResults') : t('states.empty')}</Text> : null}
      </section>
      <div className={styles.groupList}>
        {visibleGroups.map(({ group, assets }) => (
          <section className={`${pageStyles.card} ${styles.group}`} key={group.draftId}>
            <div className={styles.groupHeader}>
              <Title3 title={group.relativeId}>{group.relativeId}</Title3>
              <Text className={styles.muted}>{t('cache.groupInfo', { count: group.count, size: formatSize(group.totalSize) })}</Text>
              <Text className={styles.muted}>{t('cache.groupUpdatedAt', { date: new Date(group.updatedAt).toLocaleString() })}</Text>
            </div>
            <ul className={styles.assetList}>
              {assets.map((asset) => (
                <li className={styles.assetItem} key={asset.key} data-refresh-key={`asset:${asset.key}`} data-refresh-version={JSON.stringify(asset)}>
                  <Checkbox checked={state.selectedKeys.includes(asset.key)} onChange={() => toggle(asset.key)} disabled={state.deleting} aria-label={t('cache.selectAsset', { filename: asset.filename })} />
                  <span className={styles.assetName}>
                    <Text title={asset.filename} truncate>{asset.filename}</Text>
                    <Text size={200} title={asset.markdownPath} className={styles.muted} truncate>{asset.markdownPath}</Text>
                  </span>
                  <Text className={styles.muted}>{formatSize(asset.size)}</Text>
                  <Button appearance="subtle" aria-label={t('assets.preview')} title={t('assets.preview')} icon={<OpenRegular />} onClick={() => openPreview(asset.key)} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <Dialog open={confirmOpen} modalType="modal" onOpenChange={(_, data) => !state.deleting && setConfirmOpen(data.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{t('cache.confirmDeleteTitle')}</DialogTitle>
            <DialogContent>{t('cache.confirmDeleteDescription', { count: state.selectedKeys.length })}</DialogContent>
            <DialogContent>{t('cache.confirmDeleteWarning')}</DialogContent>
            {state.deleting ? <DialogContent role="status">{t('actions.deleting')}</DialogContent> : state.message ? <DialogContent role="alert">{state.message}</DialogContent> : null}
            <DialogActions className={styles.confirmActions}>
              <Button disabled={Boolean(state.deleting)} onClick={() => setConfirmOpen(false)}>{t('actions.cancel')}</Button>
              <Button disabled={Boolean(state.deleting)} appearance="primary" className={styles.deleteButton} icon={<PendingIcon pending={Boolean(state.deleting)}><DeleteRegular /></PendingIcon>} onClick={removeSelected}>{t('actions.delete')}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </section>
    </ContentPresence>
    </RefreshMotion>
  )
}
