import type { EditorView } from '@codemirror/view'

type ViewMeasureState = { frame: number | undefined; observers: number }
const viewMeasureStates = new WeakMap<EditorView, ViewMeasureState>()

/**
 * CM measures a block widget's border box, not its outer margins. Keep the
 * existing visual spacing inside a formatting context so it is measured too.
 */
export function containBlockWidget(element: HTMLElement) {
  const frame = document.createElement('div')
  frame.className = 'cm-hexo-block-widget'
  frame.style.display = 'flow-root'
  frame.appendChild(element)
  return frame
}

function getViewMeasureState(view: EditorView) {
  let state = viewMeasureStates.get(view)
  if (!state) {
    state = { frame: undefined, observers: 0 }
    viewMeasureStates.set(view, state)
  }
  return state
}

/** Merge asynchronous size changes into one CodeMirror measure per view and frame. */
export function requestWidgetMeasure(view: EditorView) {
  const state = getViewMeasureState(view)
  if (state.frame !== undefined) return
  state.frame = window.requestAnimationFrame(() => {
    state.frame = undefined
    if (state.observers === 0) viewMeasureStates.delete(view)
    view.requestMeasure()
  })
}

/** Keep asynchronously sized block widgets in CodeMirror's measured geometry. */
export function observeWidgetSize(view: EditorView, element: HTMLElement) {
  const state = getViewMeasureState(view)
  state.observers += 1
  let lastHeight = element.getBoundingClientRect().height
  const scheduleMeasure = () => requestWidgetMeasure(view)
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
    state.observers = Math.max(0, state.observers - 1)
    if (state.observers === 0) {
      if (state.frame !== undefined) window.cancelAnimationFrame(state.frame)
      state.frame = undefined
      viewMeasureStates.delete(view)
    }
  }
}
