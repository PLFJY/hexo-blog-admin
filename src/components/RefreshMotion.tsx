import { motionTokens } from '@fluentui/react-components'
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'

/** Animate only new/changed data objects, not unchanged rows or search/filter rerenders. */
export function RefreshMotion({ children, revision }: { children: ReactNode; revision: unknown }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const seenRef = useRef(new Map<string, string>())
  const animationsRef = useRef(new Map<Element, Animation>())
  const initialized = useRef(false)
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const seen = seenRef.current
    const animations = animationsRef.current
    let count = 0
    for (const node of root.querySelectorAll<HTMLElement>('[data-refresh-key]')) {
      const key = node.dataset.refreshKey!
      const version = node.dataset.refreshVersion ?? ''
      const changed = !seen.has(key) || seen.get(key) !== version
      seen.set(key, version)
      if (!initialized.current || !changed || window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof node.animate !== 'function') continue
      animations.get(node)?.cancel()
      const animation = node.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], {
        duration: motionTokens.durationGentle,
        delay: Math.min(count++, 5) * 25,
        easing: motionTokens.curveDecelerateMid,
        fill: 'backwards',
      })
      animations.set(node, animation)
      animation.onfinish = () => { if (animations.get(node) === animation) animations.delete(node) }
    }
    initialized.current = true
  }, [revision])
  useEffect(() => {
    const animations = animationsRef.current
    return () => { for (const animation of animations.values()) animation.cancel(); animations.clear() }
  }, [])
  return <div ref={rootRef} style={{ display: 'contents' }}>{children}</div>
}
