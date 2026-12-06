import { Body1, Button, Spinner, Text, Title1, Title3, makeStyles, tokens } from '@fluentui/react-components'
import { ArrowClockwiseRegular, ArrowRightRegular, DocumentEditRegular, OpenRegular, SettingsRegular } from '@fluentui/react-icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink, useNavigate } from 'react-router'
import { ErrorState } from '../components/ErrorState'
import { LoadingState } from '../components/LoadingState'
import { StatusBadge } from '../components/StatusBadge'
import { ApiError, getJson } from '../lib/apiClient'
import { getCachedAdminIndex, setCachedAdminIndex } from '../lib/indexCache'
import type { GitHubRepoStatus, SetupIncompleteError, SetupStatus } from '../shared/apiTypes'
import type { DraftListResponse } from '../shared/draftTypes'
import { extractFrontMatterTitle } from '../shared/frontMatter'
import type { PostTreeResponse } from '../shared/postTypes'
import { usePageStyles } from './pageStyles'

const useStyles = makeStyles({
  syncingIndicator: {
    display: 'flex',
    alignItems: 'center',
    gap: tokens.spacingHorizontalS,
    color: tokens.colorBrandForeground1,
    padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalM}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorBrandBackground2,
    fontSize: tokens.fontSizeBase200,
  },
  headerAction: { justifySelf: 'start', '@media (max-width: 480px)': { width: '100%' } },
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
    transition: 'border-color 0.15s ease, background-color 0.15s ease',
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
  twoColumn: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1.3fr) minmax(280px, 0.7fr)',
    gap: tokens.spacingHorizontalL,
    '@media (max-width: 960px)': {
      gridTemplateColumns: '1fr',
    },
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
    transition: 'all 0.1s cubic-bezier(0.4, 0, 0.2, 1)',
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
  actions: {
    display: 'grid',
    gap: tokens.spacingVerticalS,
  },
  actionButton: {
    justifyContent: 'space-between',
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
  return { connected: false, error: error instanceof Error ? error.message : 'Unknown error' }
}

function isGithubConnected(github: GitHubRepoStatus | SetupIncompleteError) {
  return 'connected' in github && github.connected
}

export function DashboardPage() {
  const styles = usePageStyles()
  const localStyles = useStyles()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [state, setState] = useState<DashboardState>({ status: 'loading' })
  const loadRequestRef = useRef(0)

  const load = () => {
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
          ? { ...current, setup, github, posts: cachedPosts, drafts, syncing: true, syncMessage: undefined }
          : { status: 'ready', setup, github, posts: cachedPosts, drafts, syncing: true })
        void getJson<PostTreeResponse>('/posts/tree').then((index) => {
          if (loadRequestRef.current !== requestId) return
          setCachedAdminIndex(index)
          setState(current => current.status === 'ready' ? { ...current, posts: index, syncing: false } : current)
        }).catch((error: unknown) => {
          if (loadRequestRef.current !== requestId) return
          setState(current => current.status === 'ready'
            ? { ...current, syncing: false, syncMessage: error instanceof Error ? error.message : 'Unknown error' }
            : current)
        })
      }).catch((error: unknown) => {
        if (loadRequestRef.current !== requestId) return
        setState(current => current.status === 'ready'
          ? { ...current, syncing: false, syncMessage: error instanceof Error ? error.message : 'Unknown error' }
          : { status: 'error', message: error instanceof Error ? error.message : 'Unknown error' })
      })
    } else {
      void Promise.all([supportingData, getJson<PostTreeResponse>('/posts/tree')])
        .then(([[setup, github, drafts], posts]) => {
          if (loadRequestRef.current !== requestId) return
          setCachedAdminIndex(posts)
          setState({ status: 'ready', setup, github, posts, drafts })
        })
        .catch((error: unknown) =>
          loadRequestRef.current === requestId && setState({ status: 'error', message: error instanceof Error ? error.message : 'Unknown error' }),
        )
    }
  }

  useEffect(() => {
    queueMicrotask(load)
    return () => { loadRequestRef.current += 1 }
  }, [])

  const recentDrafts = useMemo(() => {
    if (state.status !== 'ready') return []
    return state.drafts.drafts.slice(0, 4)
  }, [state])

  if (state.status === 'loading') return <LoadingState />
  if (state.status === 'error') return <ErrorState message={state.message} onRetry={load} />

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <div style={{ display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalM }}>
          <Title1>{t('dashboard.title')}</Title1>
          {state.status === 'ready' && state.syncing && (
            <div className={localStyles.syncingIndicator}>
              <Spinner size="tiny" />
              <Text size={200}>{t('dashboard.syncing')}</Text>
            </div>
          )}
        </div>
        <Body1>{t('dashboard.description')}</Body1>
        {state.syncMessage ? <Text role="status">{t('dashboard.refreshLimited', { message: state.syncMessage })}</Text> : null}
        <Button className={localStyles.headerAction} appearance="secondary" icon={<ArrowClockwiseRegular />} onClick={load} disabled={state.syncing}>{t('actions.refresh')}</Button>
      </header>
      <section className={localStyles.metrics}>
        <NavLink to="/posts" className={`${localStyles.metricCard} ${localStyles.metricCardLink}`}>
          <Text className={localStyles.muted}>{t('dashboard.posts')}</Text>
          <Text className={localStyles.metricValue}>{state.posts.posts.length}</Text>
          <StatusBadge status={state.posts.stale ? 'warning' : 'success'}>
            {state.posts.stale ? t('dashboard.indexStale') : t('dashboard.indexFresh')}
          </StatusBadge>
        </NavLink>
        <NavLink to="/drafts" className={`${localStyles.metricCard} ${localStyles.metricCardLink}`}>
          <Text className={localStyles.muted}>{t('dashboard.drafts')}</Text>
          <Text className={localStyles.metricValue}>{state.drafts.drafts.length}</Text>
          <Text className={localStyles.muted}>{t('dashboard.unsentWork')}</Text>
        </NavLink>
        <article className={localStyles.metricCard}>
          <Text className={localStyles.muted}>{t('dashboard.github')}</Text>
          <Text className={localStyles.metricValue}>{isGithubConnected(state.github) ? t('settings.connected') : 'missing' in state.github ? t('setup.incomplete') : t('dashboard.connectionUnknown')}</Text>
          <StatusBadge status={isGithubConnected(state.github) ? 'success' : 'warning'}>
            {('fullName' in state.github ? state.github.fullName : undefined) ?? ('error' in state.github ? state.github.error : undefined) ?? '-'}
          </StatusBadge>
        </article>
      </section>
      <section className={localStyles.twoColumn}>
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
        <section className={styles.card}>
          <Title3>{t('dashboard.quickActions')}</Title3>
          <div className={localStyles.actions}>
            <Button appearance="primary" onClick={() => navigate('/drafts/edit', { state: { newDraftSession: true } })} icon={<DocumentEditRegular />} className={localStyles.actionButton}>
              {t('drafts.newDraft')} <ArrowRightRegular />
            </Button>
            <Button as="a" href="/posts" icon={<DocumentEditRegular />} className={localStyles.actionButton}>
              {t('dashboard.openPosts')} <ArrowRightRegular />
            </Button>
            <Button as="a" href="/drafts" icon={<DocumentEditRegular />} className={localStyles.actionButton}>
              {t('dashboard.openDrafts')} <ArrowRightRegular />
            </Button>
            <Button as="a" href="/settings" icon={<SettingsRegular />} className={localStyles.actionButton}>
              {t('dashboard.openSettings')} <ArrowRightRegular />
            </Button>
            <Button
              as="a"
              href={state.setup.config.BLOG_PUBLIC_URL}
              target="_blank"
              rel="noreferrer"
              icon={<OpenRegular />}
              className={localStyles.actionButton}
              disabled={!state.setup.config.BLOG_PUBLIC_URL}
            >
              {t('dashboard.openSite')} <ArrowRightRegular />
            </Button>
          </div>
        </section>
      </section>
      <section className={styles.card}>
        <div className={styles.row}>
          <Title3>{t('dashboard.recentDrafts')}</Title3>
          <Button as="a" href="/drafts" appearance="subtle">
            {t('dashboard.viewAll')}
          </Button>
        </div>
        {recentDrafts.length > 0 ? (
          <ul className={localStyles.list}>
            {recentDrafts.map((draft) => (
              <li className={localStyles.listItem} key={draft.id}>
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
    </section>
  )
}
