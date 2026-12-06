import { Button, Text, Title3, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { ArrowExitRegular, NavigationRegular } from '@fluentui/react-icons'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { sendJson } from '../lib/apiClient'
import { flushEditorSnapshots } from '../lib/editorRecovery'
import { LanguageSwitcher } from './LanguageSwitcher'
import { ThemeSwitcher } from './ThemeSwitcher'

const useStyles = makeStyles({
  root: {
    alignItems: 'center',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    display: 'flex',
    gap: tokens.spacingHorizontalM,
    minHeight: '64px',
    padding: `0 ${tokens.spacingHorizontalXXL}`,
    backgroundColor: tokens.colorNeutralBackground1,
    '@media (max-width: 720px)': {
      padding: `0 ${tokens.spacingHorizontalM}`,
    },
  },
  menuButton: {
    display: 'none',
    '@media (max-width: 720px)': {
      display: 'inline-flex',
    },
  },
  titleBlock: {
    display: 'grid',
    flexGrow: 1,
    minWidth: 0,
  },
})

type AppHeaderProps = {
  onOpenMenu: () => void
  className?: string
}

export function AppHeader({ onOpenMenu, className }: AppHeaderProps) {
  const styles = useStyles()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [recoveryFailed, setRecoveryFailed] = useState(false)

  const logout = () => {
    const recovery = flushEditorSnapshots()
    if (!recovery.stored) {
      setRecoveryFailed(true)
      return
    }
    setRecoveryFailed(false)
    void sendJson('/auth/logout', 'POST', {}).catch(() => undefined).finally(() => navigate('/login', { replace: true }))
  }

  return (
    <header className={mergeClasses(styles.root, className)}>
      <Tooltip content={t('actions.menu')} relationship="label">
        <Button
          appearance="subtle"
          aria-label={t('actions.menu')}
          className={styles.menuButton}
          icon={<NavigationRegular />}
          onClick={onOpenMenu}
        />
      </Tooltip>
      <div className={styles.titleBlock}>
        <Title3 truncate>{t('app.name')}</Title3>
      </div>
      {recoveryFailed ? <Text role="status">{t('conflict.recoverySaveFailed')}</Text> : null}
      <ThemeSwitcher />
      <LanguageSwitcher />
      <Tooltip content={t('actions.logout')} relationship="label">
        <Button appearance="subtle" aria-label={t('actions.logout')} icon={<ArrowExitRegular />} onClick={logout} />
      </Tooltip>
    </header>
  )
}
