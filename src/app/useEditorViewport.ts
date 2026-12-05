import { useEffect, useState } from 'react'
import { getEditorViewportGeometry } from './editorViewport'

const COMPACT_WIDTH = 720

function isEditableElement(element: Element | null) {
  if (!element) return false
  return element.matches('input:not([type="button"]):not([type="submit"]):not([type="checkbox"]), textarea, [contenteditable="true"], .cm-content')
}

export function useEditorViewport() {
  const [isCompact, setIsCompact] = useState(() => typeof window !== 'undefined' && window.innerWidth <= COMPACT_WIDTH)

  useEffect(() => {
    const visualViewport = window.visualViewport
    let frame = 0
    let focusLayoutHeight = document.documentElement.clientHeight || window.innerHeight
    let focusVisualHeight = visualViewport?.height ?? window.innerHeight

    const update = () => {
      frame = 0
      const geometry = getEditorViewportGeometry({
        windowWidth: window.innerWidth,
        windowHeight: window.innerHeight,
        layoutWidth: document.documentElement.clientWidth,
        layoutHeight: document.documentElement.clientHeight,
        visualWidth: visualViewport?.width ?? window.innerWidth,
        visualHeight: visualViewport?.height ?? window.innerHeight,
        offsetTop: visualViewport?.offsetTop ?? 0,
        offsetLeft: visualViewport?.offsetLeft ?? 0,
        scale: visualViewport?.scale ?? 1,
        focusedEditable: isEditableElement(document.activeElement),
        focusLayoutHeight,
        focusVisualHeight,
      })
      const root = document.documentElement
      root.style.setProperty('--editor-viewport-width', `${geometry.width}px`)
      root.style.setProperty('--editor-viewport-height', `${geometry.height}px`)
      root.style.setProperty('--editor-viewport-offset-top', `${geometry.offsetTop}px`)
      root.style.setProperty('--editor-viewport-offset-left', `${geometry.offsetLeft}px`)
      root.dataset.editorKeyboard = geometry.keyboardVisible ? 'open' : 'closed'
      setIsCompact((current) => current === (geometry.width <= COMPACT_WIDTH) ? current : geometry.width <= COMPACT_WIDTH)
    }
    const scheduleUpdate = () => {
      if (!frame) frame = window.requestAnimationFrame(update)
    }
    const handleFocusIn = (event: FocusEvent) => {
      if (!isEditableElement(event.target as Element | null)) return
      focusLayoutHeight = document.documentElement.clientHeight || window.innerHeight
      focusVisualHeight = visualViewport?.height ?? window.innerHeight
      scheduleUpdate()
    }
    const handleFocusOut = () => {
      window.setTimeout(() => {
        if (isEditableElement(document.activeElement)) return
        focusLayoutHeight = document.documentElement.clientHeight || window.innerHeight
        focusVisualHeight = visualViewport?.height ?? window.innerHeight
        scheduleUpdate()
      }, 0)
    }

    window.addEventListener('resize', scheduleUpdate, { passive: true })
    window.addEventListener('orientationchange', scheduleUpdate, { passive: true })
    document.addEventListener('focusin', handleFocusIn, true)
    document.addEventListener('focusout', handleFocusOut, true)
    visualViewport?.addEventListener('resize', scheduleUpdate, { passive: true })
    visualViewport?.addEventListener('scroll', scheduleUpdate, { passive: true })
    update()

    return () => {
      window.removeEventListener('resize', scheduleUpdate)
      window.removeEventListener('orientationchange', scheduleUpdate)
      document.removeEventListener('focusin', handleFocusIn, true)
      document.removeEventListener('focusout', handleFocusOut, true)
      visualViewport?.removeEventListener('resize', scheduleUpdate)
      visualViewport?.removeEventListener('scroll', scheduleUpdate)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [])

  return { isCompact }
}
