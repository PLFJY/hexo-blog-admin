import { createMotionComponent, motionTokens } from '@fluentui/react-components'
import type { ReactElement } from 'react'

const ContentEntrance = createMotionComponent(({ element }) => {
  const enteringWithPage = element.closest('[data-page-transitioning="true"]') !== null
  return {
    keyframes: enteringWithPage
      ? [{ opacity: 1, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }]
      : [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }],
    duration: enteringWithPage ? motionTokens.durationNormal : motionTokens.durationGentle,
    delay: enteringWithPage ? 0 : motionTokens.durationUltraFast,
    easing: motionTokens.curveDecelerateMid,
    fill: 'none',
  }
})

/** Adds a short, staged entrance to the real page content after it becomes ready. */
export function ContentPresence({ children }: { children: ReactElement }) {
  return <ContentEntrance>{children}</ContentEntrance>
}
