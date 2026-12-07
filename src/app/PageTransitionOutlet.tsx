import { createPresenceComponent, makeStyles, mergeClasses, motionTokens, PresenceGroup } from '@fluentui/react-components'
import { useState, type ReactNode } from 'react'
import { useLocation, useMatches, useOutlet } from 'react-router'

const useStyles = makeStyles({
  pageContainer: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', minWidth: 0, minHeight: '100%', flex: 1 },
  workspacePageContainer: { gridTemplateRows: 'minmax(0, 1fr)', minHeight: 0, height: '100%' },
  pageLayer: { gridArea: '1 / 1', minWidth: 0 },
  workspacePageLayer: { height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column' },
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

export function PageTransitionOutlet() {
  const styles = useStyles()
  const location = useLocation()
  const matches = useMatches()
  const outlet = useOutlet()
  const workspace = matches.some(match => (match.handle as { layout?: string } | null)?.layout === 'editor-workspace')
  return <div className={mergeClasses(styles.pageContainer, workspace && styles.workspacePageContainer)}>
    <PresenceGroup>{outlet ? <PagePresence key={location.pathname} workspace={workspace}>{outlet}</PagePresence> : null}</PresenceGroup>
  </div>
}
