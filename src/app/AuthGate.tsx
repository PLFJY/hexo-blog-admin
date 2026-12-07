import { getUserFacingErrorMessage } from '../lib/errorMessage'
import { Button, Text, Title2, makeStyles, tokens } from '@fluentui/react-components'
import { ArrowDownloadRegular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { Link, Navigate, Outlet } from 'react-router'
import { useTranslation } from 'react-i18next'
import { ErrorState } from '../components/ErrorState'
import { LoadingState } from '../components/LoadingState'
import { getJson } from '../lib/apiClient'
import { downloadEditorRecoveryDocuments } from '../lib/editorRecovery'
import { AdminBackgroundProvider } from './AdminBackgroundProvider'

const useStyles = makeStyles({
  recoveryRoot: {
    minHeight: '100vh',
    display: 'grid',
    placeItems: 'center',
    padding: tokens.spacingHorizontalXXL,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
  },
  recoveryPanel: {
    width: 'min(520px, 100%)',
    display: 'grid',
    gap: tokens.spacingVerticalM,
    padding: tokens.spacingHorizontalXXL,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    boxShadow: tokens.shadow16,
  },
})

type RecoveryRequired = { stored: false; documents: string[] }

type AuthState =
  | { status: 'loading' }
  | { status: 'ready'; authenticated: boolean }
  | { status: 'recovery'; documents: string[] }
  | { status: 'error'; message: string }

export function AuthGate() {
  const styles = useStyles()
  const { t } = useTranslation()
  const [state, setState] = useState<AuthState>({ status: 'loading' })

  const load = () => {
    setState({ status: 'loading' })
    void getJson<{ authenticated: boolean }>('/auth/status')
      .then((result) => setState({ status: 'ready', authenticated: result.authenticated }))
      .catch((error: unknown) =>
        setState({ status: 'error', message: getUserFacingErrorMessage(error) }),
      )
  }

  useEffect(() => {
    queueMicrotask(load)
    const authExpired = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail as Partial<RecoveryRequired> | undefined : undefined
      if (detail?.stored === false) {
        setState({ status: 'recovery', documents: Array.isArray(detail.documents) ? detail.documents.filter((document): document is string => typeof document === 'string') : [] })
      } else {
        setState({ status: 'ready', authenticated: false })
      }
    }
    window.addEventListener('hba:auth-expired', authExpired)
    return () => window.removeEventListener('hba:auth-expired', authExpired)
  }, [])

  if (state.status === 'loading') return <LoadingState />
  if (state.status === 'error') return <ErrorState message={state.message} onRetry={load} />
  if (state.status === 'recovery') {
    return (
      <main className={styles.recoveryRoot}>
        <section className={styles.recoveryPanel}>
          <Title2>{t('states.error')}</Title2>
          <Text role="alert">{t('conflict.recoverySaveFailed')}</Text>
          {state.documents.length > 0 ? (
            <Button appearance="primary" icon={<ArrowDownloadRegular />} onClick={() => downloadEditorRecoveryDocuments(state.documents)}>
              {t('actions.downloadRecovery')}
            </Button>
          ) : null}
          <Link to="/login">{t('actions.continueToSignIn')}</Link>
        </section>
      </main>
    )
  }
  if (!state.authenticated) return <Navigate to="/login" replace />

  return (
    <AdminBackgroundProvider>
      <Outlet />
    </AdminBackgroundProvider>
  )
}
