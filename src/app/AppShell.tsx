import { createPresenceComponent, makeStyles, mergeClasses, motionTokens, PresenceGroup, tokens } from '@fluentui/react-components'
import { useEffect, useState, type ReactNode } from 'react'
import { useLocation, useMatches, useOutlet } from 'react-router'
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
    display: 'grid',
    gridTemplateRows: 'minmax(0, 1fr)',
    flex: 1,
    minHeight: 0,
    height: '100%',
  },
  pageContainer: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
    minWidth: 0,
    minHeight: '100%',
    flex: 1,
  },
  workspacePageLayer: {
    height: '100%',
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  pageLayer: {
    gridArea: '1 / 1',
    minWidth: 0,
  },
})

const PagePresenceMotion = createPresenceComponent({
  enter: {
    keyframes: [{ opacity: 0 }, { opacity: 1 }],
    duration: motionTokens.durationGentle,
    easing: motionTokens.curveDecelerateMid,
    fill: 'both',
  },
  exit: {
    keyframes: [{ opacity: 1 }, { opacity: 0 }],
    duration: motionTokens.durationFast,
    easing: motionTokens.curveAccelerateMid,
    fill: 'both',
  },
})

function PagePresence({ children, workspace }: { children: ReactNode; workspace: boolean }) {
  const styles = useStyles()
  const [interactive, setInteractive] = useState(true)
  const [entering, setEntering] = useState(false)
  return (
    <PagePresenceMotion
      onMotionStart={(_, { direction }) => {
        setInteractive(direction === 'enter')
        setEntering(direction === 'enter')
      }}
      onMotionFinish={(_, { direction }) => {
        if (direction === 'enter') setEntering(false)
      }}
    >
      <div
        className={mergeClasses(styles.pageLayer, workspace && styles.workspacePageLayer)}
        data-page-transitioning={entering || undefined}
        aria-hidden={!interactive || undefined}
        inert={!interactive || undefined}
      >
        {children}
      </div>
    </PagePresenceMotion>
  )
}

export function AppShell() {
  const styles = useStyles()
  const location = useLocation()
  const matches = useMatches()
  const outlet = useOutlet()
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
          <div className={mergeClasses(styles.pageContainer, editorWorkspace && styles.workspacePageContainer)}>
            <PresenceGroup>
              {outlet ? <PagePresence key={location.pathname} workspace={editorWorkspace}>{outlet}</PagePresence> : null}
            </PresenceGroup>
          </div>
        </main>
      </div>
    </div>
  )
}
