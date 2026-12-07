import { createPresenceComponent, makeStyles, mergeClasses, motionTokens } from '@fluentui/react-components'
import { useState } from 'react'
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

export function PageTransitionOutlet() {
  const styles = useStyles()
  const location = useLocation()
  const matches = useMatches()
  const outlet = useOutlet()
  const workspace = matches.some(match => (match.handle as { layout?: string } | null)?.layout === 'editor-workspace')
  const [displayed, setDisplayed] = useState(() => ({ path: location.pathname, outlet, workspace, appear: false }))
  const [entering, setEntering] = useState(false)
  const visible = displayed.path === location.pathname

  // Only one route subtree is rendered. The pending destination is taken from
  // the latest render when exit completes, so rapid navigation skips stale pages.
  return (
    <div className={mergeClasses(styles.pageContainer, displayed.workspace && styles.workspacePageContainer)}>
    <PagePresenceMotion
      key={displayed.path}
      visible={visible}
      appear={displayed.appear}
      onMotionStart={(_, { direction }) => {
        if (direction === 'enter') setEntering(true)
      }}
      onMotionFinish={(_, { direction }) => {
        if (direction === 'enter') setEntering(false)
        else {
          setEntering(true)
          setDisplayed({ path: location.pathname, outlet, workspace, appear: true })
        }
      }}
    >
      <div
        className={mergeClasses(styles.pageLayer, displayed.workspace && styles.workspacePageLayer)}
        data-page-transitioning={visible && entering || undefined}
        aria-hidden={!visible || undefined}
        inert={!visible || undefined}
      >
        {visible ? outlet : displayed.outlet}
      </div>
    </PagePresenceMotion>
    </div>
  )
}
