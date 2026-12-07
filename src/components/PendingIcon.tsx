import { Spinner, makeStyles, tokens } from '@fluentui/react-components'
import { useEffect, useState, type ReactNode } from 'react'

const useStyles = makeStyles({
  spinnerAppear: {
    animationName: { from: { opacity: 0 }, to: { opacity: 1 } },
    animationDuration: tokens.durationFaster,
    animationTimingFunction: tokens.curveDecelerateMid,
    animationFillMode: 'both',
    '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
  },
})

/** Keep the action icon in place for short requests; show Fluent's spinner only for sustained work. */
export function PendingIcon({ pending, children, delay = 900, size = 20 }: { pending: boolean; children: ReactNode; delay?: number; size?: 16 | 20 }) {
  return pending
    ? <DelayedPendingIcon delay={delay} size={size}>{children}</DelayedPendingIcon>
    : <IconSlot size={size}>{children}</IconSlot>
}

function DelayedPendingIcon({ delay, size, children }: { delay: number; size: 16 | 20; children: ReactNode }) {
  const styles = useStyles()
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const timeout = window.setTimeout(() => setVisible(true), delay)
    return () => window.clearTimeout(timeout)
  }, [delay])

  return <IconSlot size={size}>{visible ? <Spinner className={styles.spinnerAppear} size="tiny" /> : children}</IconSlot>
}

function IconSlot({ size, children }: { size: 16 | 20; children: ReactNode }) {
  return (
    <span aria-hidden="true" style={{ width: size, height: size, flex: `0 0 ${size}px`, display: 'grid', placeItems: 'center' }}>
      {children}
    </span>
  )
}
