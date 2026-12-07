import { createMotionComponent, motionTokens } from '@fluentui/react-components'
import type { ReactElement } from 'react'

const ContentEntrance = createMotionComponent<{ fadeOnly: boolean }>(({ element, fadeOnly }) => {
  const enteringWithPage = element.closest('[data-page-transitioning="true"]') !== null
  return {
    keyframes: fadeOnly
      ? [{ opacity: enteringWithPage ? 1 : 0 }, { opacity: 1 }]
      : enteringWithPage
      ? [{ opacity: 1, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }]
      : [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }],
    duration: enteringWithPage ? motionTokens.durationNormal : motionTokens.durationGentle,
    delay: enteringWithPage ? 0 : motionTokens.durationUltraFast,
    easing: motionTokens.curveDecelerateMid,
    fill: 'none',
  }
})

/** Adds a short, staged entrance to the real page content after it becomes ready. */
export function ContentPresence({ children, fadeOnly = false }: { children: ReactElement; fadeOnly?: boolean }) {
  return <ContentEntrance fadeOnly={fadeOnly}>{children}</ContentEntrance>
}
