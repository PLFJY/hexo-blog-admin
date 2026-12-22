import { RefreshMotion } from '../components/RefreshMotion'
import { useCachedPageState } from '../lib/pageCache'
import { getUserFacingErrorMessage } from '../lib/errorMessage'
import { Button, Body1, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, DialogTrigger, Divider, Field, Input, Switch, Text, Title1, Title3, makeStyles, tokens } from '@fluentui/react-components'
import { ArrowClockwiseRegular, DeleteRegular, SaveRegular } from '@fluentui/react-icons'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAdminBackground } from '../app/AdminBackgroundContext'
import { ErrorState } from '../components/ErrorState'
import { ContentPresence } from '../components/ContentPresence'
import { LoadingState } from '../components/LoadingState'
import { PendingIcon } from '../components/PendingIcon'
import { PressRevealPasswordInput } from '../components/PressRevealPasswordInput'
import { StatusBadge } from '../components/StatusBadge'
import { ApiError, getJson, sendJson } from '../lib/apiClient'
import type { AdminUiSettingsResponse, GitHubRepoStatus, SetupIncompleteError, SetupStatus, UpdateAdminUiSettingsRequest } from '../shared/apiTypes'
import type { AuthStatusResponse, AuthUser, CreateUserRequest } from '../shared/authTypes'
import { usePageStyles } from './pageStyles'

const useSettingsStyles = makeStyles({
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
  confirmSurface: { display: 'grid', gap: tokens.spacingVerticalM, width: 'min(360px, calc(100vw - 32px))' },
  confirmActions: { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: tokens.spacingHorizontalS },
  formActions: { display: 'flex', flexWrap: 'wrap', gap: tokens.spacingHorizontalS, alignItems: 'center' },
  userForm: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: tokens.spacingHorizontalS, alignItems: 'end' },
  userList: { display: 'grid', gap: tokens.spacingVerticalS, margin: 0, padding: 0, listStyleType: 'none' },
  userRow: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) auto auto',
    gap: tokens.spacingHorizontalM,
    alignItems: 'center',
    paddingBlock: tokens.spacingVerticalS,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    '@media (max-width: 540px)': { gridTemplateColumns: 'minmax(0, 1fr) auto', '& > :first-child': { gridColumn: '1 / -1' } },
  },
  statusText: { color: tokens.colorNeutralForeground3 },
  headerAction: { justifySelf: 'start', '@media (max-width: 480px)': { width: '100%' } },
})

type UserOperation = { type: 'create' } | { type: 'delete'; username: string }

type SettingsState = {
  status: 'ready'
  setup?: SetupStatus
  github?: GitHubRepoStatus | SetupIncompleteError
  users: AuthUser[]
  uiSettings?: AdminUiSettingsResponse
  currentUsername?: string
  userOperation?: UserOperation
  userError?: string
  refreshing?: boolean
}

type Section = 'setup' | 'appearance' | 'auth' | 'users'
type UserAccess = 'pending' | 'admin' | 'non-admin' | 'error'

const githubFallback = (error: unknown): GitHubRepoStatus | SetupIncompleteError => {
  if (error instanceof ApiError && typeof error.payload === 'object' && error.payload !== null) {
    const payload = error.payload as Partial<SetupIncompleteError>
    if (payload.error === 'SETUP_INCOMPLETE' && Array.isArray(payload.missing)) {
      return { error: 'SETUP_INCOMPLETE', missing: payload.missing }
    }
  }

  return { connected: false, error: getUserFacingErrorMessage(error) }
}

export function SettingsPage() {
  const styles = usePageStyles()
  const localStyles = useSettingsStyles()
  const { t } = useTranslation()
  const { setAssetPublicUrlDebug, setBackgroundUrl } = useAdminBackground()
  const [state, setState] = useCachedPageState<SettingsState>('SettingsPage:v2', { status: 'ready', users: [] })
  const [sectionErrors, setSectionErrors] = useState<Partial<Record<Section, string>>>({})
  // Cached page data is not evidence of the current session's permissions.
  const [userAccess, setUserAccess] = useState<UserAccess>('pending')
  const loadRequestRef = useRef(0)
  const uiMutationVersionRef = useRef(0)
  const userOperationRef = useRef<UserOperation | undefined>(undefined)
  const userMutationVersionRef = useRef(0)
  const usersRef = useRef<AuthUser[]>(state.users)

  const load = useCallback(() => {
    const requestId = ++loadRequestRef.current
    const userMutationVersion = userMutationVersionRef.current
    const uiMutationVersion = uiMutationVersionRef.current
    const isCurrent = () => loadRequestRef.current === requestId
    setState((current) => ({ ...current, refreshing: true }))
    setSectionErrors({})

    const reportError = (section: Section, error: unknown) => {
      if (isCurrent()) setSectionErrors((current) => ({
        ...current, [section]: getUserFacingErrorMessage(error),
      }))
    }

    const loadUsers = async () => {
      let auth: AuthStatusResponse
      try {
        auth = await getJson<AuthStatusResponse>('/auth/status')
      } catch (error) {
        if (!isCurrent()) return
        usersRef.current = []
        setUserAccess('error')
        setState((current) => ({ ...current, users: [], currentUsername: undefined }))
        reportError('auth', error)
        return
      }
      if (!isCurrent()) return
      if (!auth.authenticated || auth.user?.role !== 'admin') {
        usersRef.current = []
        setUserAccess('non-admin')
        setState((current) => ({ ...current, users: [], currentUsername: auth.user?.username, userError: undefined }))
        return
      }

      try {
        const { users } = await getJson<{ users: AuthUser[] }>('/users')
        if (!isCurrent()) return
        if (userMutationVersionRef.current === userMutationVersion && !userOperationRef.current) usersRef.current = users
        setState((current) => ({ ...current, users: usersRef.current, currentUsername: auth.user?.username }))
        setUserAccess('admin')
      } catch (error) {
        if (!isCurrent()) return
        // Never present a stale user list as successfully loaded after a denial.
        usersRef.current = []
        setState((current) => ({ ...current, users: [], currentUsername: undefined }))
        setUserAccess('error')
        reportError('users', error)
      }
    }

    // Each section settles independently. A failed optional request must not
    // prevent the other sections from rendering or being used.
    void Promise.allSettled([
      getJson<SetupStatus>('/setup/status').then((setup) => {
        if (isCurrent()) setState((current) => ({ ...current, setup }))
      }).catch((error: unknown) => reportError('setup', error)),
      getJson<GitHubRepoStatus>('/github/repo').catch(githubFallback).then((github) => {
        if (isCurrent()) setState((current) => ({ ...current, github }))
      }),
      getJson<AdminUiSettingsResponse>('/settings/ui').then((uiSettings) => {
        if (isCurrent() && uiMutationVersionRef.current === uiMutationVersion) {
          setState((current) => ({ ...current, uiSettings }))
        }
      }).catch((error: unknown) => reportError('appearance', error)),
      loadUsers(),
    ]).then(() => {
      if (isCurrent()) setState((current) => ({ ...current, refreshing: false }))
    })
  }, [setState])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => { if (!cancelled) load() })
    return () => { cancelled = true; loadRequestRef.current += 1 }
  }, [load])

  const github = state.github
  const githubConnected = Boolean(github && 'connected' in github && github.connected)
  const createUser = async (request: CreateUserRequest) => {
    if (userOperationRef.current) throw new Error('A user operation is already in progress')
    const operation: UserOperation = { type: 'create' }
    userOperationRef.current = operation
    userMutationVersionRef.current += 1
    setState((current) => ({ ...current, userOperation: operation, userError: undefined }))
    try {
      const user = await sendJson<AuthUser>('/users', 'POST', request)
      if (!usersRef.current.some((item) => item.username === user.username)) usersRef.current = [...usersRef.current, user]
      userMutationVersionRef.current += 1
      setState((current) => !current.users.some((item) => item.username === user.username)
        ? { ...current, users: [...current.users, user], userError: undefined }
        : current)
      return user
    } catch (error) {
      setState((current) => ({ ...current, userError: getUserFacingErrorMessage(error) }))
      throw error
    } finally {
      userOperationRef.current = undefined
      setState((current) => ({ ...current, userOperation: undefined }))
    }
  }
  const deleteUser = async (username: string) => {
    if (userOperationRef.current) throw new Error('A user operation is already in progress')
    const operation: UserOperation = { type: 'delete', username }
    userOperationRef.current = operation
    userMutationVersionRef.current += 1
    setState((current) => ({ ...current, userOperation: operation, userError: undefined }))
    try {
      await sendJson<{ deleted: boolean }>(`/users/${encodeURIComponent(username)}`, 'DELETE')
      usersRef.current = usersRef.current.filter((user) => user.username !== username)
      userMutationVersionRef.current += 1
      setState((current) => ({ ...current, users: current.users.filter((user) => user.username !== username), userError: undefined }))
    } catch (error) {
      setState((current) => ({ ...current, userError: getUserFacingErrorMessage(error) }))
      throw error
    } finally {
      userOperationRef.current = undefined
      setState((current) => ({ ...current, userOperation: undefined }))
    }
  }
  const updateUiSettings = (request: UpdateAdminUiSettingsRequest) =>
    sendJson<AdminUiSettingsResponse>('/settings/ui', 'PUT', request).then((uiSettings) => {
      uiMutationVersionRef.current += 1
      setBackgroundUrl(uiSettings.backgroundUrl)
      setAssetPublicUrlDebug(uiSettings.assetPublicUrlDebug)
      setState((current) => ({ ...current, uiSettings }))
      return uiSettings
    })

  return (
    <RefreshMotion revision={[state.users, state.github, state.setup]}>
    <ContentPresence>
    <section className={styles.page}>
      <header className={styles.header}>
        <Title1>{t('settings.title')}</Title1>
        <Body1>{t('settings.description')}</Body1>
        <Button className={localStyles.headerAction} appearance="secondary" aria-busy={Boolean(state.refreshing)} disabled={state.refreshing} icon={<PendingIcon pending={Boolean(state.refreshing)}><ArrowClockwiseRegular /></PendingIcon>} onClick={load}>
          {t('actions.refresh')}
        </Button>
      </header>
      <section className={styles.card}>
        <Title3>{t('settings.systemStatus')}</Title3>
        {sectionErrors.setup ? <ErrorState message={sectionErrors.setup} onRetry={load} /> : state.setup ? (
        <>
        <div className={styles.row}>
          <Text weight="semibold">{t('settings.setupStatus')}</Text>
          <StatusBadge status={state.setup.configured ? 'success' : 'danger'}>
            {state.setup.configured ? t('setup.configured') : t('setup.incomplete')}
          </StatusBadge>
        </div>
        {state.setup.missing.length > 0 ? (
          <div>
            <Text>{t('setup.missing')}</Text>
            <ul>
              {state.setup.missing.map((item) => <li key={item}><code>{item}</code></li>)}
            </ul>
          </div>
        ) : null}
        <details>
          <summary>{t('settings.setupDetails')}</summary>
          <pre className={styles.codeBlock}><code>{JSON.stringify(state.setup.config, null, 2)}</code></pre>
        </details>
        </>
        ) : <LoadingState />}
        <Divider />
        {github ? (
        <>
        <div className={styles.row}>
          <Text weight="semibold">{t('settings.githubStatus')}</Text>
          <StatusBadge status={githubConnected ? 'success' : 'danger'}>
            {githubConnected ? t('settings.connected') : t('settings.failed')}
          </StatusBadge>
        </div>
        <details>
          <summary>{t('settings.githubDetails')}</summary>
          <pre className={styles.codeBlock}><code>{JSON.stringify(github, null, 2)}</code></pre>
        </details>
        </>
        ) : <LoadingState />}
      </section>
      {state.uiSettings ? (
        <>
          {sectionErrors.appearance ? <ErrorState message={sectionErrors.appearance} onRetry={load} /> : null}
          <AppearanceSettings uiSettings={state.uiSettings} onUpdate={updateUiSettings} />
        </>
      ) : (
        <section className={styles.card}>
          <Title3>{t('settings.appearanceTitle')}</Title3>
          {sectionErrors.appearance ? <ErrorState message={sectionErrors.appearance} onRetry={load} /> : <LoadingState />}
        </section>
      )}
      <DraftWritingSettings />
      {userAccess === 'admin' ? (
        <UserManager
          users={state.users}
          currentUsername={state.currentUsername}
          operation={state.userOperation}
          error={state.userError}
          onCreate={createUser}
          onDelete={deleteUser}
        />
      ) : userAccess === 'error' || userAccess === 'pending' ? (
        <section className={styles.card}>
          <Title3>{t('auth.users')}</Title3>
          {userAccess === 'error' ? <ErrorState message={sectionErrors.auth ?? sectionErrors.users} onRetry={load} /> : <LoadingState />}
        </section>
      ) : null}
    </section>
    </ContentPresence>
    </RefreshMotion>
  )
}

function DraftWritingSettings() {
  const styles = usePageStyles()
  const { t } = useTranslation()

  return (
    <section className={styles.card}>
      <Title3>{t('settings.writingTitle')}</Title3>
      <Text>{t('settings.draftLocalSaveNote')}</Text>
    </section>
  )
}

type AppearanceSettingsProps = {
  uiSettings: AdminUiSettingsResponse
  onUpdate: (request: UpdateAdminUiSettingsRequest) => Promise<AdminUiSettingsResponse>
}

function AppearanceSettings({ uiSettings, onUpdate }: AppearanceSettingsProps) {
  const styles = usePageStyles()
  const localStyles = useSettingsStyles()
  const { t } = useTranslation()
  const [backgroundUrl, setBackgroundUrl] = useState(uiSettings.backgroundUrl)
  const [assetPublicUrlDebug, setAssetPublicUrlDebug] = useState(uiSettings.assetPublicUrlDebug)
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [message, setMessage] = useState('')
  const hasUnsavedChanges = backgroundUrl !== uiSettings.backgroundUrl || assetPublicUrlDebug !== uiSettings.assetPublicUrlDebug
  const currentValuesRef = useRef({ backgroundUrl, assetPublicUrlDebug })

  const save = () => {
    const submitted = { backgroundUrl, assetPublicUrlDebug }
    currentValuesRef.current = submitted
    setStatus('saving')
    setMessage('')
    void onUpdate(submitted)
      .then((settings) => {
        const editedDuringSave = currentValuesRef.current.backgroundUrl !== submitted.backgroundUrl
          || currentValuesRef.current.assetPublicUrlDebug !== submitted.assetPublicUrlDebug
        if (!editedDuringSave) {
          currentValuesRef.current = { backgroundUrl: settings.backgroundUrl, assetPublicUrlDebug: settings.assetPublicUrlDebug }
          setBackgroundUrl(settings.backgroundUrl)
          setAssetPublicUrlDebug(settings.assetPublicUrlDebug)
        }
        setStatus(editedDuringSave ? 'idle' : 'saved')
      })
      .catch((error: unknown) => {
        setStatus('error')
        setMessage(getUserFacingErrorMessage(error))
      })
  }

  return (
    <section className={styles.card}>
      <Title3>{t('settings.appearanceTitle')}</Title3>
      <Field label={t('settings.backgroundUrlLabel')} hint={t('settings.backgroundUrlHint')}>
        <Input value={backgroundUrl} placeholder="https://example.com/background.jpg" onChange={(_, data) => {
          const next = { ...currentValuesRef.current, backgroundUrl: data.value }
          currentValuesRef.current = next
          setBackgroundUrl(data.value)
        }} />
      </Field>
      <Field label={t('settings.assetPublicUrlDebugLabel')}>
        <Switch
          checked={assetPublicUrlDebug}
          label={assetPublicUrlDebug ? t('actions.enabled') : t('actions.disabled')}
          onChange={(_, data) => {
            const next = { ...currentValuesRef.current, assetPublicUrlDebug: data.checked }
            currentValuesRef.current = next
            setAssetPublicUrlDebug(data.checked)
          }}
        />
      </Field>
      <div className={localStyles.formActions}>
        <Button appearance="primary" icon={<PendingIcon pending={status === 'saving'}><SaveRegular /></PendingIcon>} onClick={save} disabled={status === 'saving'}>
          {t('actions.save')}
        </Button>
        <Button
          appearance="secondary"
          onClick={() => {
            const next = { ...currentValuesRef.current, backgroundUrl: '' }
            currentValuesRef.current = next
            setBackgroundUrl('')
            setStatus('idle')
            setMessage('')
          }}
        >
          {t('actions.clear')}
        </Button>
        {status === 'saved' && <Text className={localStyles.statusText}>{t('settings.saved')}</Text>}
        {status === 'saving' ? <Text className={localStyles.statusText} role="status">{t('actions.saving')}</Text> : hasUnsavedChanges ? <Text className={localStyles.statusText}>{t('settings.unsavedChanges')}</Text> : null}
        {status === 'error' && <Text className={localStyles.statusText}>{message}</Text>}
      </div>
    </section>
  )
}

type UserManagerProps = {
  users: AuthUser[]
  currentUsername?: string
  operation?: { type: 'create' } | { type: 'delete'; username: string }
  error?: string
  onCreate: (request: CreateUserRequest) => Promise<AuthUser>
  onDelete: (username: string) => Promise<void>
}

function UserManager({ users, currentUsername, operation, error, onCreate, onDelete }: UserManagerProps) {
  const styles = usePageStyles()
  const localStyles = useSettingsStyles()
  const { t } = useTranslation()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')

  return (
    <section className={styles.card}>
      <Title3>{t('auth.users')}</Title3>
      <div className={localStyles.userForm}>
        <Field label={t('auth.username')}>
          <Input value={username} onChange={(_, data) => setUsername(data.value)} />
        </Field>
        <Field label={t('auth.password')}>
          <PressRevealPasswordInput value={password} onChange={(_, data) => setPassword(data.value)} autoComplete="new-password" />
        </Field>
        <Button
          appearance="primary"
          icon={<PendingIcon pending={operation?.type === 'create'}><SaveRegular /></PendingIcon>}
          aria-busy={operation?.type === 'create'}
          disabled={Boolean(operation) || !username.trim() || !password}
          onClick={() => {
            void onCreate({ username, password }).then(() => {
              setUsername('')
              setPassword('')
            }).catch(() => undefined)
          }}
        >
          {t('auth.newUser')}
        </Button>
      </div>
      {error ? <Text role="alert">{error}</Text> : null}
      <ul className={localStyles.userList}>
        {users.map((user) => (
          <li key={user.username} data-refresh-key={`user:${user.username}`} data-refresh-version={JSON.stringify(user)}>
            <div className={localStyles.userRow}>
              <Text>{user.username}</Text>
              <Text>{user.username === currentUsername ? t('auth.currentUser') : user.builtIn ? t('auth.builtInAdmin') : user.role}</Text>
              <DeleteUserDialog
                disabled={user.builtIn || user.username === currentUsername || Boolean(operation)}
                pending={operation?.type === 'delete' && operation.username === user.username}
                username={user.username}
                onConfirm={() => onDelete(user.username)}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function DeleteUserDialog({ username, disabled, pending, onConfirm }: { username: string; disabled?: boolean; pending?: boolean; onConfirm: () => Promise<void> }) {
  const styles = useSettingsStyles()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={(_, data) => setOpen(data.open)}>
      <DialogTrigger disableButtonEnhancement>
        <Button appearance="primary" className={styles.dangerPrimaryButton} icon={<DeleteRegular />} disabled={disabled}>
          {t('auth.deleteUser')}
        </Button>
      </DialogTrigger>
      <DialogSurface className={styles.confirmSurface}>
        <DialogBody>
          <DialogTitle>{t('auth.confirmDeleteUserTitle')}</DialogTitle>
          <DialogContent>{t('auth.confirmDeleteUserDescription', { username })}</DialogContent>
          <DialogActions className={styles.confirmActions}>
            <Button disabled={pending} onClick={() => setOpen(false)}>{t('actions.cancel')}</Button>
            <Button appearance="primary" className={styles.dangerPrimaryButton} icon={<PendingIcon pending={Boolean(pending)}><DeleteRegular /></PendingIcon>} aria-busy={Boolean(pending)} disabled={pending} onClick={() => {
              void onConfirm().then(() => setOpen(false)).catch(() => undefined)
            }}>{pending ? t('actions.deleting') : t('actions.delete')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
