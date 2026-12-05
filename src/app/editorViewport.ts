export type EditorViewportInput = {
  windowWidth: number
  windowHeight: number
  layoutWidth: number
  layoutHeight: number
  visualWidth: number
  visualHeight: number
  offsetTop: number
  offsetLeft: number
  scale: number
  focusedEditable: boolean
  focusLayoutHeight: number
  focusVisualHeight: number
}

export function getEditorViewportGeometry(input: EditorViewportInput) {
  const width = Math.max(0, Math.min(input.windowWidth, input.layoutWidth || input.windowWidth, input.visualWidth || input.windowWidth))
  const height = Math.max(0, Math.min(input.windowHeight, input.visualHeight || input.windowHeight))
  const keyboardHeightDelta = Math.max(
    input.focusLayoutHeight - input.layoutHeight,
    input.focusVisualHeight - input.visualHeight,
  )
  const keyboardVisible = input.focusedEditable && input.scale <= 1.05 && keyboardHeightDelta >= 160

  return {
    width,
    height,
    offsetTop: Math.max(0, input.offsetTop),
    offsetLeft: Math.max(0, input.offsetLeft),
    scale: input.scale,
    keyboardVisible,
  }
}
