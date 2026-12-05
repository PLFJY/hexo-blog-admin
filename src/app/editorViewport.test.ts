import { describe, expect, it } from 'vitest'
import { getEditorViewportGeometry } from './editorViewport'

const viewport = (overrides: Partial<Parameters<typeof getEditorViewportGeometry>[0]> = {}) => getEditorViewportGeometry({
  windowWidth: 390,
  windowHeight: 844,
  layoutWidth: 390,
  layoutHeight: 844,
  visualWidth: 390,
  visualHeight: 844,
  offsetTop: 0,
  offsetLeft: 0,
  scale: 1,
  focusedEditable: false,
  focusLayoutHeight: 844,
  focusVisualHeight: 844,
  ...overrides,
})

describe('editor viewport geometry', () => {
  it('uses the visible viewport without applying a second keyboard subtraction', () => {
    expect(viewport({
      windowHeight: 560,
      layoutHeight: 560,
      visualHeight: 560,
      focusedEditable: true,
      focusLayoutHeight: 844,
      focusVisualHeight: 844,
    })).toMatchObject({ height: 560, keyboardVisible: true })
  })

  it('does not classify pinch zoom, address bar changes, or an external keyboard as an on-screen keyboard', () => {
    expect(viewport({ visualHeight: 600, focusedEditable: true, focusVisualHeight: 844, scale: 1.4 }).keyboardVisible).toBe(false)
    expect(viewport({ visualHeight: 760, focusedEditable: true, focusVisualHeight: 844 }).keyboardVisible).toBe(false)
    expect(viewport({ visualHeight: 844, focusedEditable: true }).keyboardVisible).toBe(false)
  })

  it('uses the smaller visible geometry and preserves visual viewport offsets', () => {
    expect(viewport({ windowWidth: 430, layoutWidth: 430, visualWidth: 410, visualHeight: 520, offsetTop: 38, offsetLeft: 10 }))
      .toMatchObject({ width: 410, height: 520, offsetTop: 38, offsetLeft: 10 })
  })
})
