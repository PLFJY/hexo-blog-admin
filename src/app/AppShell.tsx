import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { useEffect, useState } from 'react'
import { Outlet, useLocation, useMatches } from 'react-router'
import { AppHeader } from './AppHeader'
import { AppNav } from './AppNav'

const useStyles = makeStyles({
  root: {
    display: 'flex',
    flexDirection: 'column',
    height: '100vh',
    '@supports (height: 100dvh)': { height: '100dvh' },
    overflow: 'hidden',
    boxSizing: 'border-box',
    backgroundColor: tokens.colorNeutralBackground1,
    backgroundImage: 'var(--admin-background-layer)',
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat',
    backgroundSize: 'cover',
  },
  mobileHidden: {
    display: 'none',
    '@media (max-width: 720px)': { display: 'none' },
  },
  body: {
    display: 'grid',
    flexGrow: 1,
    minHeight: 0,
    height: '100%',
    transition: `grid-template-columns ${tokens.durationGentle} ${tokens.curveEasyEase}`,
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
    '@media (max-width: 720px)': {
      display: 'flex',
      flexDirection: 'column',
      height: 0,
      overflow: 'hidden',
    },
  },
  workspaceBody: {
    minHeight: 0,
    overflow: 'hidden',
    '@media (max-width: 720px)': {
      flex: 1,
      height: 0,
    },
  },
  desktopNav: {
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    '@media (max-width: 720px)': {
      display: 'none',
    },
  },
  main: {
    minWidth: 0,
    flexGrow: 1,
    overflow: 'auto',
    padding: tokens.spacingHorizontalXXL,
    '@media (max-width: 720px)': {
      padding: tokens.spacingHorizontalM,
      overflowY: 'auto',
      minHeight: 0,
      height: '100%',
    },
  },
  workspaceMain: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    overflow: 'hidden',
    padding: 0,
    paddingBottom: 0,
    '@media (max-width: 720px)': {
      flex: 1,
      height: 0,
      paddingBottom: 0,
    },
  },
  workspacePageContainer: {
    display: 'flex',
    flexDirection: 'column',
    flex: 1,
    minHeight: 0,
  },
  pageContainer: {
    animationName: {
      from: { opacity: 0 },
      to: { opacity: 1 },
    },
    animationDuration: tokens.durationFast,
    animationTimingFunction: tokens.curveDecelerateMid,
    animationFillMode: 'both',
    '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
  },
})

export function AppShell() {
  const styles = useStyles()
  const location = useLocation()
  const matches = useMatches()
  const editorWorkspace = matches.some((match) => (match.handle as { layout?: string } | null)?.layout === 'editor-workspace')
  const [mobileOpen, setMobileOpen] = useState(false)
  const [navCollapsed, setNavCollapsed] = useState(() => {
    try { return window.localStorage.getItem('admin-nav-collapsed') === 'true' } catch { return false }
  })
  useEffect(() => {
    try { window.localStorage.setItem('admin-nav-collapsed', String(navCollapsed)) } catch { /* storage is optional */ }
  }, [navCollapsed])
  return (
    <div className={styles.root} data-testid="app-shell">
      <AppHeader className={editorWorkspace ? styles.mobileHidden : undefined} onOpenMenu={() => setMobileOpen(true)} />
      <AppNav type="overlay" open={mobileOpen && !editorWorkspace} onOpenChange={setMobileOpen} />
      <div className={mergeClasses(styles.body, editorWorkspace && styles.workspaceBody)} style={{ gridTemplateColumns: editorWorkspace ? 'minmax(0, 1fr)' : navCollapsed ? '72px minmax(0, 1fr)' : '280px minmax(0, 1fr)' }}>
        {!editorWorkspace ? <aside className={styles.desktopNav}>
          <AppNav type="inline" collapsed={navCollapsed} onCollapsedChange={setNavCollapsed} />
        </aside> : null}
        <main className={mergeClasses(styles.main, editorWorkspace && styles.workspaceMain)}>
          <div key={location.pathname} className={mergeClasses(styles.pageContainer, editorWorkspace && styles.workspacePageContainer)}>
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
