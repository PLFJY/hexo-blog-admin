import {
  NavDrawer,
  NavDrawerBody,
  NavDrawerHeader,
  NavItem,
  Tooltip,
  Button,
  Title2,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components'
import {
  DocumentBulletListRegular,
  PanelLeftContractRegular,
  PanelLeftExpandRegular,
  HomeRegular,
  ImageRegular,
  PaintBrushRegular,
  SettingsRegular,
  TextBulletListSquareRegular,
  CodeRegular,
} from '@fluentui/react-icons'
import { useTranslation } from 'react-i18next'
import { useMatches, useNavigate } from 'react-router'

const useStyles = makeStyles({
  drawer: {
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
    minWidth: 0,
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    width: '100%',
    overflowX: 'hidden',
  },
  inlineDrawer: {
    height: '100%',
  },
  overlayDrawer: {
    height: '100dvh',
    width: 'min(280px, max(220px, 65vw), 85vw)',
  },
  header: {
    padding: `${tokens.spacingVerticalL} ${tokens.spacingHorizontalL}`,
    display: 'flex',
    alignItems: 'center',
    gap: tokens.spacingHorizontalS,
  },
  collapseButton: {
    margin: tokens.spacingHorizontalS,
    transition: `transform ${tokens.durationFaster} ${tokens.curveEasyEase}`,
    ':active': {
      transform: 'scale(0.95)',
    },
    '@media (prefers-reduced-motion: reduce)': {
      transition: 'none',
      ':active': { transform: 'none' },
    },
  },
  navLabel: {
    display: 'inline-block',
    maxWidth: '200px',
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    verticalAlign: 'middle',
    opacity: 1,
    transition: `max-width ${tokens.durationGentle} ${tokens.curveEasyEase}, opacity ${tokens.durationFast} ${tokens.curveDecelerateMid} ${tokens.durationUltraFast}`,
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
  },
  navLabelCollapsed: {
    maxWidth: 0,
    opacity: 0,
    transition: `max-width ${tokens.durationGentle} ${tokens.curveEasyEase}, opacity ${tokens.durationFast} ${tokens.curveAccelerateMid}`,
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
  },
})

type AppNavProps = {
  type: 'inline' | 'overlay'
  open?: boolean
  onOpenChange?: (open: boolean) => void
  collapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
}

const navItems = [
  { value: 'dashboard', path: '/', icon: <HomeRegular />, labelKey: 'nav.dashboard' },
  { value: 'posts', path: '/posts', icon: <DocumentBulletListRegular />, labelKey: 'nav.posts' },
  { value: 'drafts', path: '/drafts', icon: <TextBulletListSquareRegular />, labelKey: 'nav.drafts' },
  { value: 'cache', path: '/cache', icon: <ImageRegular />, labelKey: 'nav.cache' },
  { value: 'hexo-settings', path: '/hexo-settings', icon: <CodeRegular />, labelKey: 'nav.hexoSettings' },
  { value: 'theme-settings', path: '/theme-settings', icon: <PaintBrushRegular />, labelKey: 'nav.themeSettings' },
  { value: 'settings', path: '/settings', icon: <SettingsRegular />, labelKey: 'nav.settings' },
] as const

export function AppNav({ type, open, onOpenChange, collapsed, onCollapsedChange }: AppNavProps) {
  const styles = useStyles()
  const matches = useMatches()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const navigation = [...matches].reverse().map((match) => (match.handle as { navigation?: string } | null)?.navigation)
    .find((value) => navItems.some((item) => item.value === value)) ?? 'dashboard'

  return (
    <NavDrawer
      className={mergeClasses(styles.drawer, type === 'inline' ? styles.inlineDrawer : styles.overlayDrawer)}
      type={type}
      open={type === 'inline' ? true : open}
      selectedValue={navigation}
      onOpenChange={(_, data: { open: boolean }) => onOpenChange?.(data.open)}
    >
      {type === 'overlay' && (
        <NavDrawerHeader className={styles.header}>
          <Title2>{t('app.name')}</Title2>
        </NavDrawerHeader>
      )}
      <NavDrawerBody>
        {type === 'inline' ? (
          <Button
            className={styles.collapseButton}
            appearance="subtle"
            icon={collapsed ? <PanelLeftExpandRegular /> : <PanelLeftContractRegular />}
            onClick={() => onCollapsedChange?.(!collapsed)}
            aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
          />
        ) : null}
        {navItems.map((item) => {
          const navItem = (
            <NavItem
              key={item.value}
              icon={item.icon}
              value={item.value}
              aria-label={t(item.labelKey)}
              onClick={() => {
                navigate(item.path)
                onOpenChange?.(false)
              }}
            >
              <span
                aria-hidden={collapsed && type === 'inline' || undefined}
                className={mergeClasses(styles.navLabel, collapsed && type === 'inline' && styles.navLabelCollapsed)}
              >
                {t(item.labelKey)}
              </span>
            </NavItem>
          )
          return type === 'inline' && collapsed
            ? <Tooltip key={item.value} content={t(item.labelKey)} relationship="label">{navItem}</Tooltip>
            : navItem
        })}
      </NavDrawerBody>
    </NavDrawer>
  )
}
