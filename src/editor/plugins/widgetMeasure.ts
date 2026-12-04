import type { EditorView } from '@codemirror/view'

/** Keep asynchronously sized block widgets in CodeMirror's measured geometry. */
export function observeWidgetSize(view: EditorView, element: HTMLElement) {
  let frame = 0
  let lastHeight = element.getBoundingClientRect().height
  const scheduleMeasure = () => {
    if (frame) return
    frame = window.requestAnimationFrame(() => {
      frame = 0
      view.requestMeasure()
    })
  }
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver((entries) => {
    const height = entries[0]?.contentRect.height
    if (height === undefined || Math.abs(height - lastHeight) < 1) return
    lastHeight = height
    scheduleMeasure()
  })
  observer?.observe(element)
  element.addEventListener('load', scheduleMeasure, true)
  element.addEventListener('error', scheduleMeasure, true)
  return () => {
    observer?.disconnect()
    element.removeEventListener('load', scheduleMeasure, true)
    element.removeEventListener('error', scheduleMeasure, true)
    if (frame) window.cancelAnimationFrame(frame)
  }
}
