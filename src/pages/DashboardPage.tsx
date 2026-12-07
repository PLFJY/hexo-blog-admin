import { RefreshMotion } from '../components/RefreshMotion'
import { useCachedPageState } from '../lib/pageCache'
import { getUserFacingErrorMessage } from '../lib/errorMessage'
import { Button, Text, Title1, Title3, makeStyles, tokens } from '@fluentui/react-components'
import { ArrowClockwiseRegular, DocumentEditRegular, OpenRegular } from '@fluentui/react-icons'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink, useNavigate } from 'react-router'
import { ErrorState } from '../components/ErrorState'
import { ContentPresence } from '../components/ContentPresence'
import { LoadingState } from '../components/LoadingState'
import { PendingIcon } from '../components/PendingIcon'
import { StatusBadge } from '../components/StatusBadge'
import { ApiError, getJson } from '../lib/apiClient'
import { getCachedAdminIndex, setCachedAdminIndex } from '../lib/indexCache'
import type { GitHubRepoStatus, SetupIncompleteError, SetupStatus } from '../shared/apiTypes'
import type { DraftListResponse } from '../shared/draftTypes'
import { extractFrontMatterTitle } from '../shared/frontMatter'
import type { PostTreeResponse } from '../shared/postTypes'
import { usePageStyles } from './pageStyles'

const useStyles = makeStyles({
  metrics: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: tokens.spacingHorizontalM,
  },
  metricCard: {
    display: 'grid',
    gap: tokens.spacingVerticalXS,
    padding: tokens.spacingHorizontalL,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground1,
    textDecorationLine: 'none',
    minWidth: 0,
  },
  metricCardLink: {
    transition: `border-color ${tokens.durationFaster} ${tokens.curveEasyEase}, background-color ${tokens.durationFaster} ${tokens.curveEasyEase}`,
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
    ':hover': {
      borderTopColor: tokens.colorNeutralStroke1Hover,
      borderRightColor: tokens.colorNeutralStroke1Hover,
      borderBottomColor: tokens.colorNeutralStroke1Hover,
      borderLeftColor: tokens.colorNeutralStroke1Hover,
    },
    ':focus-visible': { outlineStyle: 'solid', outlineColor: tokens.colorStrokeFocus2, outlineWidth: tokens.strokeWidthThick, outlineOffset: '2px' },
  },
  metricValue: {
    fontSize: '28px',
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: '36px',
  },
  list: {
    display: 'grid',
    gap: tokens.spacingVerticalS,
    margin: 0,
    padding: 0,
    listStyleType: 'none',
  },
  listItem: {
    display: 'block',
  },
  listItemLink: {
    display: 'grid',
    gap: tokens.spacingVerticalXXS,
    padding: tokens.spacingHorizontalM,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    textDecorationLine: 'none',
    transition: `border-color ${tokens.durationUltraFast} ${tokens.curveEasyEase}, background-color ${tokens.durationUltraFast} ${tokens.curveEasyEase}`,
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
    ':hover': {
      borderTopColor: tokens.colorNeutralStroke1Hover,
      borderRightColor: tokens.colorNeutralStroke1Hover,
      borderBottomColor: tokens.colorNeutralStroke1Hover,
      borderLeftColor: tokens.colorNeutralStroke1Hover,
      backgroundColor: tokens.colorNeutralBackground1Hover,
    },
    ':focus-visible': {
      outlineStyle: 'solid',
      outlineWidth: tokens.strokeWidthThick,
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: '2px',
    },
  },
  muted: {
    color: tokens.colorNeutralForeground3,
  },
})

type DashboardState =
  | { status: 'loading' }
  | {
      status: 'ready'
      setup: SetupStatus
      github: GitHubRepoStatus | SetupIncompleteError
      posts: PostTreeResponse
      drafts: DraftListResponse
      syncing?: boolean
      syncMessage?: string
    }
  | { status: 'error'; message: string }

function statusColor(ok: boolean) {
  return ok ? 'success' : 'danger'
}

function githubFallback(error: unknown): GitHubRepoStatus | SetupIncompleteError {
  if (error instanceof ApiError && typeof error.payload === 'object' && error.payload !== null) {
    const payload = error.payload as Partial<SetupIncompleteError>
    if (payload.error === 'SETUP_INCOMPLETE' && Array.isArray(payload.missing)) return { error: 'SETUP_INCOMPLETE', missing: payload.missing }
  }
  return { connected: false, error: getUserFacingErrorMessage(error) }
}

function isGithubConnected(github: GitHubRepoStatus | SetupIncompleteError) {
  return 'connected' in github && github.connected
}

export function DashboardPage() {
  const styles = usePageStyles()
  const localStyles = useStyles()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [state, setState] = useCachedPageState<DashboardState>('DashboardPage', { status: 'loading' })
  const loadRequestRef = useRef(0)

  const load = useCallback(() => {
    const requestId = ++loadRequestRef.current
    const cachedPosts = getCachedAdminIndex()
    setState((current) => current.status === 'ready'
      ? { ...current, syncing: true, syncMessage: undefined }
      : { status: 'loading' })
    const supportingData = Promise.all([
      getJson<SetupStatus>('/setup/status'),
      getJson<GitHubRepoStatus>('/github/repo').catch(githubFallback),
      getJson<DraftListResponse>('/drafts'),
    ])
    if (cachedPosts) {
      void supportingData.then(([setup, github, drafts]) => {
        if (loadRequestRef.current !== requestId) return
        setState((current) => current.status === 'ready'
          ? { ...current, setup, github, drafts, syncing: true, syncMessage: undefined }
          : { status: 'ready', setup, github, posts: cachedPosts, drafts, syncing: true })
        void getJson<PostTreeResponse>('/posts/tree').then((index) => {
          if (loadRequestRef.current !== requestId) return
          setCachedAdminIndex(index)
          setState(current => current.status === 'ready' ? { ...current, posts: index, syncing: false } : current)
        }).catch((error: unknown) => {
          if (loadRequestRef.current !== requestId) return
          setState(current => current.status === 'ready'
            ? { ...current, syncing: false, syncMessage: getUserFacingErrorMessage(error) }
            : current)
        })
      }).catch((error: unknown) => {
        if (loadRequestRef.current !== requestId) return
        setState(current => current.status === 'ready'
          ? { ...current, syncing: false, syncMessage: getUserFacingErrorMessage(error) }
          : { status: 'error', message: getUserFacingErrorMessage(error) })
      })
    } else {
      void Promise.all([supportingData, getJson<PostTreeResponse>('/posts/tree')])
        .then(([[setup, github, drafts], posts]) => {
          if (loadRequestRef.current !== requestId) return
          setCachedAdminIndex(posts)
          setState({ status: 'ready', setup, github, posts, drafts })
        })
        .catch((error: unknown) =>
          loadRequestRef.current === requestId && setState({ status: 'error', message: getUserFacingErrorMessage(error) }),
        )
    }
  }, [setState])

  useEffect(() => {
    queueMicrotask(load)
    return () => { loadRequestRef.current += 1 }
  }, [load])

  const recentDrafts = useMemo(() => {
    if (state.status !== 'ready') return []
    return state.drafts.drafts.slice(0, 4)
  }, [state])

  if (state.status === 'loading') return <LoadingState />
  if (state.status === 'error') return <ErrorState message={state.message} onRetry={load} />

  return (
    <RefreshMotion revision={[state.posts, state.drafts, state.github, state.setup]}>
    <ContentPresence>
    <section className={styles.page}>
      <header className={styles.header}>
        <div style={{ display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalM }}>
          <Title1>{t('dashboard.title')}</Title1>
        </div>
        {state.syncMessage ? <Text role="status">{t('dashboard.refreshLimited', { message: state.syncMessage })}</Text> : null}
        <div className={styles.row}>
          <Button appearance="primary" icon={<DocumentEditRegular />} onClick={() => navigate('/drafts/edit', { state: { newDraftSession: true } })}>{t('drafts.newDraft')}</Button>
          <Button as="a" href={state.setup.config.BLOG_PUBLIC_URL} target="_blank" rel="noreferrer" icon={<OpenRegular />} disabled={!state.setup.config.BLOG_PUBLIC_URL}>{t('dashboard.openSite')}</Button>
          <Button appearance="secondary" aria-busy={Boolean(state.syncing)} icon={<PendingIcon pending={Boolean(state.syncing)}><ArrowClockwiseRegular /></PendingIcon>} onClick={load} disabled={state.syncing}>{t('actions.refresh')}</Button>
        </div>
      </header>
        <section className={styles.card} aria-busy={state.syncing}>
        <div className={styles.row}>
          <Title3>{t('dashboard.recentDrafts')}</Title3>
          <Button as="a" href="/drafts" appearance="subtle">
            {t('dashboard.viewAll')}
          </Button>
        </div>
        {recentDrafts.length > 0 ? (
          <ul className={localStyles.list}>
            {recentDrafts.map((draft) => (
              <li className={localStyles.listItem} key={draft.id} data-refresh-key={`draft:${draft.id}`} data-refresh-version={draft.updatedAt}>
                <NavLink className={localStyles.listItemLink} to={`/drafts/edit?draftId=${encodeURIComponent(draft.id)}`}>
                  <Text weight="semibold">{extractFrontMatterTitle(draft.markdown) || draft.relativeId || t('dashboard.untitledDraft')}</Text>
                  <Text className={localStyles.muted}>{draft.relativeId || '-'}</Text>
                  <Text className={localStyles.muted}>{t('dashboard.updatedAt')}: {new Date(draft.updatedAt).toLocaleString()}</Text>
                </NavLink>
              </li>
            ))}
          </ul>
        ) : (
          <Text className={localStyles.muted}>{t('dashboard.noDrafts')}</Text>
        )}
      </section>
      <section className={localStyles.metrics}>
        <NavLink to="/posts" className={`${localStyles.metricCard} ${localStyles.metricCardLink}`} data-refresh-key="metric:posts" data-refresh-version={`${state.posts.posts.length}:${state.posts.stale}`}>
          <Text className={localStyles.muted}>{t('dashboard.posts')}</Text>
          <Text className={localStyles.metricValue}>{state.posts.posts.length}</Text>
          <StatusBadge status={state.posts.stale ? 'warning' : 'success'}>
            {state.posts.stale ? t('dashboard.indexStale') : t('dashboard.indexFresh')}
          </StatusBadge>
        </NavLink>
        <NavLink to="/drafts" className={`${localStyles.metricCard} ${localStyles.metricCardLink}`} data-refresh-key="metric:drafts" data-refresh-version={state.drafts.drafts.length}>
          <Text className={localStyles.muted}>{t('dashboard.drafts')}</Text>
          <Text className={localStyles.metricValue}>{state.drafts.drafts.length}</Text>
          <Text className={localStyles.muted}>{t('dashboard.unsentWork')}</Text>
        </NavLink>
        <article className={localStyles.metricCard} data-refresh-key="metric:github" data-refresh-version={JSON.stringify(state.github)}>
          <Text className={localStyles.muted}>{t('dashboard.github')}</Text>
          <Text className={localStyles.metricValue}>{isGithubConnected(state.github) ? t('settings.connected') : 'missing' in state.github ? t('setup.incomplete') : t('dashboard.connectionUnknown')}</Text>
          <StatusBadge status={isGithubConnected(state.github) ? 'success' : 'warning'}>
            {('fullName' in state.github ? state.github.fullName : undefined) ?? ('error' in state.github ? state.github.error : undefined) ?? '-'}
          </StatusBadge>
        </article>
      </section>
      <section className={styles.card}>
        <div className={styles.row}>
          <Title3>{t('dashboard.systemStatus')}</Title3>
          <StatusBadge status={statusColor(state.setup.configured)}>
            {state.setup.configured ? t('setup.configured') : t('setup.incomplete')}
          </StatusBadge>
        </div>
        <Text>{t('dashboard.repo')}: {('fullName' in state.github ? state.github.fullName : undefined) ?? `${state.setup.config.GITHUB_OWNER ?? '-'} / ${state.setup.config.GITHUB_REPO ?? '-'}`}</Text>
        <Text>{t('dashboard.branch')}: {state.setup.config.GITHUB_BRANCH}</Text>
        <Text>{t('dashboard.postsDir')}: {state.setup.config.POSTS_DIR}</Text>
        <Text>{t('dashboard.indexGeneratedAt')}: {state.posts.generatedAt ?? '-'}</Text>
      </section>
    </section>
    </ContentPresence>
    </RefreshMotion>
  )
}
