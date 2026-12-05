import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { useState } from 'react'
import { Outlet, useLocation, useMatches } from 'react-router'
import { AppHeader } from './AppHeader'
import { AppNav } from './AppNav'
import { EditorWorkspaceProvider } from './EditorWorkspaceProvider'
import { useEditorViewport } from './useEditorViewport'

const useStyles = makeStyles({
  root: {
    display: 'flex',
    flexDirection: 'column',
    height: '100vh',
    overflow: 'hidden',
    boxSizing: 'border-box',
    backgroundColor: tokens.colorNeutralBackground1,
    backgroundImage: 'var(--admin-background-layer)',
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat',
    backgroundSize: 'cover',
  },
  mobileEditorRoot: {
    '@media (max-width: 720px)': {
      position: 'fixed',
      top: 'var(--editor-viewport-offset-top, 0px)',
      left: 'var(--editor-viewport-offset-left, 0px)',
      width: 'var(--editor-viewport-width, 100vw)',
      height: 'var(--editor-viewport-height, 100dvh)',
      zIndex: 20,
      overflow: 'hidden',
    },
  },
  mobileHidden: {
    '@media (max-width: 720px)': { display: 'none' },
  },
  body: {
    display: 'grid',
    flexGrow: 1,
    minHeight: 0,
    height: '100%',
    transition: 'grid-template-columns 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
    '@media (max-width: 720px)': {
      display: 'flex',
      flexDirection: 'column',
      height: 'auto',
      overflowY: 'auto',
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
      overflowX: 'hidden',
      paddingBottom: '80px',
    },
  },
  workspaceMain: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    overflow: 'hidden',
    padding: 0,
  },
  workspacePageContainer: {
    display: 'flex',
    flexDirection: 'column',
    flex: 1,
    minHeight: 0,
  },
  focusHeader: {
    display: 'none',
  },
  focusNav: {
    display: 'none',
  },
  pageContainer: {
    animationName: {
      from: { opacity: 0 },
      to: { opacity: 1 },
    },
    animationDuration: '0.4s',
    animationTimingFunction: 'cubic-bezier(0.4, 0, 0.2, 1)',
    animationFillMode: 'both',
  },
})

export function AppShell() {
  const styles = useStyles()
  const location = useLocation()
  const matches = useMatches()
  const editorWorkspace = matches.some((match) => (match.handle as { layout?: string } | null)?.layout === 'editor-workspace')
  const { isCompact } = useEditorViewport()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [navCollapsed, setNavCollapsed] = useState(false)
  const [focusModeState, setFocusModeState] = useState({ pathname: location.pathname, enabled: false })
  const focusMode = focusModeState.pathname === location.pathname && focusModeState.enabled
  const setFocusMode = (enabled: boolean) => setFocusModeState({ pathname: location.pathname, enabled })

  return (
    <EditorWorkspaceProvider value={{ focusMode, setFocusMode }}>
    <div className={mergeClasses(styles.root, editorWorkspace && isCompact && styles.mobileEditorRoot)}>
      <AppHeader className={mergeClasses(focusMode && styles.focusHeader, editorWorkspace && isCompact && styles.mobileHidden)} onOpenMenu={() => setMobileOpen(true)} />
      <AppNav type="overlay" open={mobileOpen && !editorWorkspace} onOpenChange={setMobileOpen} />
      <div className={mergeClasses(styles.body, editorWorkspace && styles.workspaceBody)} style={{ gridTemplateColumns: focusMode ? 'minmax(0, 1fr)' : navCollapsed ? '72px minmax(0, 1fr)' : '280px minmax(0, 1fr)' }}>
        <aside className={mergeClasses(styles.desktopNav, focusMode && styles.focusNav)}>
          <AppNav type="inline" collapsed={navCollapsed} onCollapsedChange={setNavCollapsed} />
        </aside>
        <main className={mergeClasses(styles.main, editorWorkspace && styles.workspaceMain)}>
          <div key={location.pathname} className={mergeClasses(styles.pageContainer, editorWorkspace && styles.workspacePageContainer)}>
            <Outlet />
          </div>
        </main>
      </div>
    </div>
    </EditorWorkspaceProvider>
  )
}
