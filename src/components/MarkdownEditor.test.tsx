// @vitest-environment jsdom

import { act, createElement } from 'react'
import { undo } from '@codemirror/commands'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { MarkdownEditor } from './MarkdownEditor'

const appTheme = vi.hoisted(() => ({ resolvedMode: 'light' as 'light' | 'dark' }))

vi.mock('../app/themeContext', () => ({
  useAppTheme: () => ({ resolvedMode: appTheme.resolvedMode }),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@fluentui/react-components', () => {
  const Component = () => null
  return {
    Button: Component,
    ColorArea: Component,
    ColorPicker: Component,
    ColorSlider: Component,
    Field: Component,
    Input: Component,
    Popover: Component,
    PopoverSurface: Component,
    PopoverTrigger: Component,
    Tooltip: Component,
    makeStyles: () => () => ({}),
    tokens: {
      borderRadiusCircular: '1px',
      borderRadiusMedium: '1px',
      colorNeutralBackground1: '1px',
      colorNeutralForeground1: '1px',
      colorNeutralStroke1: '1px',
      colorNeutralStroke2: '1px',
      spacingHorizontalXS: '1px',
      spacingVerticalM: '1px',
      spacingVerticalS: '1px',
      spacingVerticalXS: '1px',
    },
  }
})

vi.mock('@fluentui/react-icons', () => {
  const Icon = () => null
  return {
    ArrowRedoRegular: Icon,
    ArrowUndoRegular: Icon,
    ChevronDownRegular: Icon,
    CodeBlockRegular: Icon,
    CodeRegular: Icon,
    HighlightRegular: Icon,
    LinkRegular: Icon,
    TextBoldRegular: Icon,
    TextItalicRegular: Icon,
    TextQuoteRegular: Icon,
    TextStrikethroughRegular: Icon,
    TextUnderlineRegular: Icon,
  }
})

describe('MarkdownEditor sessions', () => {
  let root: Root | undefined
  let container: HTMLDivElement

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    appTheme.resolvedMode = 'light'
    container = document.createElement('div')
    document.body.appendChild(container)
    Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] })
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => new DOMRect(),
    })
    Object.defineProperty(HTMLElement.prototype, 'getClientRects', { configurable: true, value: () => [] })
    Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => new DOMRect(),
    })
  })

  afterEach(() => {
    if (root) act(() => root?.unmount())
    root = undefined
    container.remove()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
    vi.restoreAllMocks()
  })

  it('keeps its EditorView, selection, history, and CRLF through mode and theme changes', async () => {
    const markdown = '# Heading\r\n\r\n|a|b|\r\n|-|-|\r\n|x|y|'
    const onChange = vi.fn()
    const onEditorViewChange = vi.fn()
    root = createRoot(container)

    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: markdown,
        onChange,
        onEditorViewChange,
        mode: 'live',
        documentKey: 'post-1',
      }))
    })

    const view = onEditorViewChange.mock.calls.map(([candidate]) => candidate).filter(Boolean).at(-1) as EditorView
    expect(view).toBeInstanceOf(EditorView)
    expect(view.state.doc.sliceString(0, view.state.doc.length, '\r\n')).toBe(markdown)
    view.dispatch({ selection: { anchor: 4, head: 11 } })
    const selection = view.state.selection.main
    await act(async () => {
      view.dispatch({ changes: { from: view.state.doc.length, insert: '!' } })
    })
    expect(onChange).toHaveBeenLastCalledWith(`${markdown}!`)

    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: markdown,
        onChange,
        onEditorViewChange,
        mode: 'source',
        documentKey: 'post-1',
      }))
    })
    appTheme.resolvedMode = 'dark'
    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: markdown,
        onChange,
        onEditorViewChange,
        mode: 'split',
        documentKey: 'post-1',
      }))
    })
    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: markdown,
        onChange,
        onEditorViewChange,
        mode: 'live',
        documentKey: 'post-1',
      }))
    })

    expect(onEditorViewChange.mock.calls.filter(([candidate]) => candidate === view)).toHaveLength(1)
    expect(view.state.selection.main).toEqual(selection)
    expect(view.state.doc.sliceString(0, view.state.doc.length, '\r\n')).toBe(`${markdown}!`)
    await act(async () => {
      expect(undo(view)).toBe(true)
    })
    expect(view.state.doc.sliceString(0, view.state.doc.length, '\r\n')).toBe(markdown)
    expect(onChange).toHaveBeenLastCalledWith(markdown)
  })

  it('consumes an external edit request once and isolates a new document session', async () => {
    const onChange = vi.fn()
    const onEditConsumed = vi.fn()
    const onEditorViewChange = vi.fn()
    const request = { id: 12, kind: 'insert' as const, text: '!' }
    root = createRoot(container)

    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: 'first',
        onChange,
        onEditConsumed,
        onEditorViewChange,
        editRequest: request,
        documentKey: 'first',
      }))
    })
    const firstView = onEditorViewChange.mock.calls.map(([candidate]) => candidate).filter(Boolean).at(-1) as EditorView
    expect(firstView.state.doc.toString()).toBe('!first')
    expect(onEditConsumed).toHaveBeenCalledTimes(1)

    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: '!first',
        onChange,
        onEditConsumed,
        onEditorViewChange,
        editRequest: request,
        documentKey: 'first',
      }))
    })
    expect(firstView.state.doc.toString()).toBe('!first')
    expect(onEditConsumed).toHaveBeenCalledTimes(1)

    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: 'second',
        onChange,
        onEditConsumed,
        onEditorViewChange,
        documentKey: 'second',
      }))
    })
    const secondView = onEditorViewChange.mock.calls.map(([candidate]) => candidate).filter(Boolean).at(-1) as EditorView
    expect(secondView).not.toBe(firstView)
    expect(secondView.state.doc.toString()).toBe('second')
  })
})
