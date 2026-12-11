import { getUserFacingErrorMessage } from '../lib/errorMessage'
import { Button, Field, Input, Text, Title1, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { LockClosedRegular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { LanguageSwitcher } from '../app/LanguageSwitcher'
import { ThemeSwitcher } from '../app/ThemeSwitcher'
import { ErrorState } from '../components/ErrorState'
import { LoadingState } from '../components/LoadingState'
import { PendingIcon } from '../components/PendingIcon'
import { PressRevealPasswordInput } from '../components/PressRevealPasswordInput'
import { ApiError, getJson, sendJson } from '../lib/apiClient'
import { safeRemoveLocalStorage } from '../lib/storage'
import type { SetupStatus } from '../shared/apiTypes'
import { SetupRequiredPage } from './SetupRequiredPage'
import { TurnstileChallenge } from '../components/TurnstileChallenge'

const useStyles = makeStyles({
  root: {
    minHeight: '100vh',
    display: 'grid',
    placeItems: 'center',
    padding: tokens.spacingHorizontalXXL,
    backgroundImage:
      'linear-gradient(var(--login-background-overlay), var(--login-background-overlay)), url("https://t.alcy.cc/ycy")',
    backgroundSize: 'cover',
    backgroundPosition: 'center',
    backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground1,
    '@media (max-width: 480px)': {
      padding: tokens.spacingHorizontalM,
    },
  },
  toolbar: {
    position: 'fixed',
    top: tokens.spacingVerticalM,
    right: tokens.spacingHorizontalM,
    display: 'flex',
    gap: tokens.spacingHorizontalXS,
    padding: tokens.spacingVerticalXS,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow8,
  },
  panel: {
    display: 'grid',
    gap: tokens.spacingVerticalXL,
    padding: tokens.spacingVerticalXXL,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow64,
    transition: `width ${tokens.durationGentle} ${tokens.curveEasyEase}, max-height ${tokens.durationGentle} ${tokens.curveEasyEase}`,
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
    '@media (max-width: 480px)': {
      padding: tokens.spacingVerticalXL,
    },
  },
  loginPanel: {
    width: 'min(420px, 100%)',
    maxHeight: 'calc(100vh - 32px)',
    overflow: 'auto',
  },
  setupPanel: {
    width: 'min(1120px, 100%)',
    maxHeight: 'min(820px, calc(100vh - 48px))',
    overflow: 'auto',
    '@media (max-width: 720px)': {
      maxHeight: 'calc(100vh - 32px)',
    },
  },
  heading: {
    display: 'grid',
    gap: tokens.spacingVerticalXS,
    textAlign: 'center',
  },
  subtitle: {
    color: tokens.colorNeutralForeground3,
  },
  form: {
    display: 'grid',
    gap: tokens.spacingVerticalL,
  },
})

type LoginPageProps = {
  onLoggedIn?: () => void
}

type SetupState =
  | { status: 'loading' }
  | { status: 'ready'; setup: SetupStatus }
  | { status: 'error'; message: string }

export function LoginPage({ onLoggedIn }: LoginPageProps) {
  const styles = useStyles()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [setupState, setSetupState] = useState<SetupState>({ status: 'loading' })
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)
  const [challengeToken, setChallengeToken] = useState<string | null>(null)
  const [challengeAttempt, setChallengeAttempt] = useState(0)
  const [retryUntil, setRetryUntil] = useState(0)
  const [waitSeconds, setWaitSeconds] = useState(0)

  useEffect(() => {
    if (!retryUntil) return
    const update = () => {
      const remaining = Math.max(0, Math.ceil((retryUntil - Date.now()) / 1000))
      setWaitSeconds(remaining)
      if (!remaining) setRetryUntil(0)
    }
    update()
    const timer = window.setInterval(update, 250)
    return () => window.clearInterval(timer)
  }, [retryUntil])

  const refreshSetup = async (options?: { commit?: boolean }) => {
    const setup = await getJson<SetupStatus>('/setup/status')
    safeRemoveLocalStorage('setup-login-transition')
    if (options?.commit !== false) setSetupState({ status: 'ready', setup })
    return setup
  }

  useEffect(() => {
    queueMicrotask(() => {
      void refreshSetup().catch((error: unknown) => {
        setSetupState({ status: 'error', message: getUserFacingErrorMessage(error) })
      })
    })
  }, [])

  const login = async () => {
    if (loggingIn || Date.now() < retryUntil || challengeToken === null) return

    setError('')
    setLoggingIn(true)

    try {
      await sendJson<{ authenticated: boolean }>('/auth/login', 'POST', { username, password, turnstileToken: challengeToken })
      onLoggedIn?.()
      navigate('/')
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 429) {
        const seconds = Math.max(1, Math.ceil((reason.retryAfterMs ?? 60_000) / 1000))
        setRetryUntil(Date.now() + seconds * 1000)
        setWaitSeconds(seconds)
      } else {
        const payload = reason instanceof ApiError ? reason.payload : null
        const challengeError = payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string' && payload.error.startsWith('CHALLENGE_')
        setError(challengeError ? t('auth.challengeError') : reason instanceof ApiError && reason.status === 401 ? t('auth.invalidPassword') : getUserFacingErrorMessage(reason))
      }
      setLoggingIn(false)
      setChallengeToken(null)
      setChallengeAttempt(value => value + 1)
    }
  }

  if (setupState.status === 'loading') return <LoadingState />
  if (setupState.status === 'error') {
    return <ErrorState message={setupState.message} onRetry={() => void refreshSetup()} />
  }

  const configured = setupState.setup.configured

  return (
    <main className={styles.root}>
      <div className={styles.toolbar}>
        <ThemeSwitcher />
        <LanguageSwitcher />
      </div>
      <section className={mergeClasses(styles.panel, configured ? styles.loginPanel : styles.setupPanel)}>
        {configured ? (
          <>
            <header className={styles.heading}>
              <Title1>{t('app.name')}</Title1>
              <Text className={styles.subtitle}>{t('app.subtitle')}</Text>
            </header>
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault()
                void login()
              }}
            >
              <Field label={t('auth.username')}>
                <Input
                  value={username}
                  onChange={(_, data) => setUsername(data.value)}
                  autoComplete="username"
                  autoFocus
                />
              </Field>
              <Field label={t('auth.password')} validationState={waitSeconds > 0 ? 'warning' : error ? 'error' : undefined} validationMessage={waitSeconds > 0 ? t('auth.rateLimited', { seconds: waitSeconds }) : error}>
                <PressRevealPasswordInput
                  value={password}
                  onChange={(_, data) => setPassword(data.value)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    void login()
                  }}
                  autoComplete="current-password"
                />
              </Field>
              <TurnstileChallenge key={challengeAttempt} onToken={setChallengeToken} errorLabel={t('auth.challengeError')} retryLabel={t('auth.retryChallenge')} />
              <Button
                appearance="primary"
                aria-busy={loggingIn}
                disabled={loggingIn || waitSeconds > 0 || challengeToken === null}
                icon={<PendingIcon pending={loggingIn}><LockClosedRegular /></PendingIcon>}
                type="submit"
              >
                {loggingIn ? t('auth.loggingIn') : t('auth.login')}
              </Button>
            </form>
          </>
        ) : (
          <SetupRequiredPage setup={setupState.setup} onRefresh={refreshSetup} embedded />
        )}
      </section>
    </main>
  )
}
