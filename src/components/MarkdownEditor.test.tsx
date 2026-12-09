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
    Menu: Component,
    MenuButton: Component,
    MenuItem: Component,
    MenuList: Component,
    MenuPopover: Component,
    MenuTrigger: Component,
    Overflow: Component,
    OverflowItem: Component,
    Toolbar: Component,
    ToolbarDivider: Component,
    ToolbarGroup: Component,
    ToolbarButton: Component,
    Tooltip: Component,
    useIsOverflowItemVisible: () => false,
    useOverflowMenu: () => ({ ref: { current: null }, isOverflowing: false, overflowCount: 0 }),
    mergeClasses: (...classes: string[]) => classes.filter(Boolean).join(' '),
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
    CheckboxCheckedRegular: Icon,
    ChevronDownRegular: Icon,
    CodeBlockRegular: Icon,
    CodeRegular: Icon,
    DividerShortRegular: Icon,
    FlowchartRegular: Icon,
    HighlightRegular: Icon,
    ImageRegular: Icon,
    LinkRegular: Icon,
    MathFormulaRegular: Icon,
    MoreHorizontalRegular: Icon,
    TableRegular: Icon,
    TextBoldRegular: Icon,
    TextBulletListRegular: Icon,
    TextHeader1Regular: Icon,
    TextItalicRegular: Icon,
    TextNumberListLtrRegular: Icon,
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
    await act(async () => {
      view.dispatch({ selection: { anchor: 4, head: 11 } })
    })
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
    const request = { id: 'insert-one', documentKey: 'first', kind: 'insert' as const, text: '!' }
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

  it('applies explicit external document updates through the existing EditorView and history', async () => {
    const onChange = vi.fn()
    const onEditConsumed = vi.fn()
    const onEditorViewChange = vi.fn()
    root = createRoot(container)

    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: 'local document',
        onChange,
        onEditConsumed,
        onEditorViewChange,
        documentKey: 'same-document',
      }))
    })
    const view = onEditorViewChange.mock.calls.map(([candidate]) => candidate).filter(Boolean).at(-1) as EditorView
    await act(async () => {
      view.dispatch({ changes: { from: view.state.doc.length, insert: ' edit' }, selection: { anchor: view.state.doc.length + 5 } })
    })
    const request = { id: 'replace-one', documentKey: 'same-document', kind: 'replace-document' as const, markdown: 'merged cloud document', expectedMarkdown: 'local document edit', source: 'conflict-resolution' as const }

    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: request.markdown,
        onChange,
        onEditConsumed,
        onEditorViewChange,
        editRequest: request,
        documentKey: 'same-document',
      }))
    })

    expect(onEditorViewChange.mock.calls.filter(([candidate]) => candidate === view)).toHaveLength(1)
    expect(view.state.doc.toString()).toBe(request.markdown)
    expect(onEditConsumed).toHaveBeenCalledWith(request.id)
    await act(async () => {
      expect(undo(view)).toBe(true)
    })
    expect(view.state.doc.toString()).toBe('local document edit')
  })

  it('does not let an unversioned same-document value overwrite editor text', async () => {
    const onChange = vi.fn()
    const onEditorViewChange = vi.fn()
    root = createRoot(container)

    await act(async () => {
      root?.render(createElement(MarkdownEditor, { value: 'initial', onChange, onEditorViewChange, documentKey: 'same-document' }))
    })
    const view = onEditorViewChange.mock.calls.map(([candidate]) => candidate).filter(Boolean).at(-1) as EditorView
    await act(async () => {
      view.dispatch({ changes: { from: view.state.doc.length, insert: ' local' } })
    })
    await act(async () => {
      root?.render(createElement(MarkdownEditor, { value: 'stale external value', onChange, onEditorViewChange, documentKey: 'same-document' }))
    })

    expect(view.state.doc.toString()).toBe('initial local')
  })

  it('rejects a versioned whole-document update when its expected Markdown is stale', async () => {
    const onChange = vi.fn()
    const onEditConsumed = vi.fn()
    const onEditRejected = vi.fn()
    const onEditorViewChange = vi.fn()
    root = createRoot(container)

    await act(async () => {
      root?.render(createElement(MarkdownEditor, { value: 'base', onChange, onEditConsumed, onEditRejected, onEditorViewChange, documentKey: 'same-document' }))
    })
    const view = onEditorViewChange.mock.calls.map(([candidate]) => candidate).filter(Boolean).at(-1) as EditorView
    await act(async () => {
      view.dispatch({ changes: { from: view.state.doc.length, insert: ' local' } })
    })
    const request = { id: 'stale-replace', documentKey: 'same-document', kind: 'replace-document' as const, markdown: 'server response', expectedMarkdown: 'base', source: 'server-response' as const }

    await act(async () => {
      root?.render(createElement(MarkdownEditor, { value: request.markdown, onChange, onEditConsumed, onEditRejected, onEditorViewChange, editRequest: request, documentKey: 'same-document' }))
    })

    expect(view.state.doc.toString()).toBe('base local')
    expect(onEditRejected).toHaveBeenCalledWith(request, 'base local')
    expect(onEditConsumed).not.toHaveBeenCalled()
  })

  it('maps a pasted-image insertion anchor across edits while the upload is pending', async () => {
    const onChange = vi.fn()
    const onPasteImages = vi.fn()
    const onEditConsumed = vi.fn()
    const onEditorViewChange = vi.fn()
    root = createRoot(container)

    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: 'before after',
        onChange,
        onPasteImages,
        onEditConsumed,
        onEditorViewChange,
        documentKey: 'same-document',
      }))
    })
    const view = onEditorViewChange.mock.calls.map(([candidate]) => candidate).filter(Boolean).at(-1) as EditorView
    await act(async () => {
      view.dispatch({ selection: { anchor: 7 } })
    })
    const file = new File(['image'], 'clip.png', { type: 'image/png' })
    const paste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent
    Object.defineProperty(paste, 'clipboardData', {
      value: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }] },
    })
    await act(async () => {
      view.dom.dispatchEvent(paste)
    })
    expect(onPasteImages).toHaveBeenCalledTimes(1)
    const [, anchorId, finishAnchor] = onPasteImages.mock.calls[0] as [File[], string, (requestIds: string[]) => void]
    const firstRequest = {
      id: 'paste-result-1',
      documentKey: 'same-document',
      kind: 'insert' as const,
      text: '![clip](clip.png)',
      anchorId,
    }
    const secondRequest = {
      ...firstRequest,
      id: 'paste-result-2',
      text: '![clip-2](clip-2.png)',
    }
    await act(async () => finishAnchor([firstRequest.id, secondRequest.id]))

    await act(async () => {
      view.dispatch({ changes: { from: 7, insert: 'typed ' } })
    })
    await act(async () => {
      view.dispatch({ changes: { from: 2, insert: 'X' }, selection: { anchor: 3 } })
    })
    const renderRequest = (request: typeof firstRequest) => root?.render(createElement(MarkdownEditor, {
      value: 'before after',
      onChange,
      onPasteImages,
      onEditConsumed,
      onEditorViewChange,
      editRequest: request,
      documentKey: 'same-document',
    }))
    await act(async () => {
      renderRequest(firstRequest)
    })
    expect(view.state.doc.toString()).toBe('beXfore typed ![clip](clip.png)after')
    expect(view.state.selection.main.head).toBe(3)
    expect(onEditConsumed).toHaveBeenCalledWith(firstRequest.id)

    await act(async () => {
      renderRequest(secondRequest)
    })
    expect(view.state.doc.toString()).toBe('beXfore typed ![clip](clip.png)![clip-2](clip-2.png)after')
    expect(view.state.selection.main.head).toBe(3)
    expect(onEditConsumed).toHaveBeenCalledWith(secondRequest.id)

    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: 'before after',
        onChange,
        onPasteImages,
        onEditConsumed,
        onEditorViewChange,
        documentKey: 'same-document',
      }))
    })
    expect(view.state.doc.toString()).toBe('beXfore typed ![clip](clip.png)![clip-2](clip-2.png)after')
  })

  it('preserves a changed selection and inserts the uploaded image at its mapped safe edge', async () => {
    const onChange = vi.fn()
    const onPasteImages = vi.fn()
    const onEditConsumed = vi.fn()
    const onEditorViewChange = vi.fn()
    root = createRoot(container)

    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: 'before after',
        onChange,
        onPasteImages,
        onEditConsumed,
        onEditorViewChange,
        documentKey: 'same-document',
      }))
    })
    const view = onEditorViewChange.mock.calls.map(([candidate]) => candidate).filter(Boolean).at(-1) as EditorView
    await act(async () => view.dispatch({ selection: { anchor: 0, head: 6 } }))
    const file = new File(['image'], 'clip.png', { type: 'image/png' })
    const paste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent
    Object.defineProperty(paste, 'clipboardData', {
      value: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }] },
    })
    await act(async () => view.dom.dispatchEvent(paste))
    const [, anchorId, finishAnchor] = onPasteImages.mock.calls[0] as [File[], string, (requestIds: string[]) => void]
    const request = {
      id: 'paste-after-selection-edit',
      documentKey: 'same-document',
      kind: 'insert' as const,
      text: '![clip](clip.png)',
      anchorId,
    }
    await act(async () => finishAnchor([request.id]))
    await act(async () => {
      view.dispatch({ changes: { from: 0, to: 6, insert: 'kept' }, selection: { anchor: 10 } })
    })
    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: 'before after',
        onChange,
        onPasteImages,
        onEditConsumed,
        onEditorViewChange,
        editRequest: request,
        documentKey: 'same-document',
      }))
    })

    expect(view.state.doc.toString()).toBe('kept![clip](clip.png) after')
    expect(onEditConsumed).toHaveBeenCalledWith(request.id)
  })

  it('does not apply a queued external document over newer local input on blur', async () => {
    const onChange = vi.fn()
    const onEditorViewChange = vi.fn()
    root = createRoot(container)

    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: 'original document',
        onChange,
        onEditorViewChange,
        documentKey: 'same-document',
      }))
    })
    const view = onEditorViewChange.mock.calls.map(([candidate]) => candidate).filter(Boolean).at(-1) as EditorView

    await act(async () => {
      view.focus()
      root?.render(createElement(MarkdownEditor, {
        value: 'external replacement',
        onChange,
        onEditorViewChange,
        documentKey: 'same-document',
      }))
    })
    expect(view.state.doc.toString()).toBe('original document')

    await act(async () => {
      view.dispatch({ changes: { from: view.state.doc.length, insert: ' plus local input' } })
      view.contentDOM.blur()
    })

    expect(view.state.doc.toString()).toBe('original document plus local input')
  })

  it('leaves the find shortcut to the browser instead of opening an editor search panel', async () => {
    const onEditorViewChange = vi.fn()
    root = createRoot(container)

    await act(async () => {
      root?.render(createElement(MarkdownEditor, {
        value: 'findable text',
        onChange: () => undefined,
        onEditorViewChange,
        documentKey: 'find-shortcut',
      }))
    })
    const view = onEditorViewChange.mock.calls.map(([candidate]) => candidate).filter(Boolean).at(-1) as EditorView
    const event = new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true })

    await act(async () => {
      view.contentDOM.dispatchEvent(event)
    })

    expect(event.defaultPrevented).toBe(false)
    expect(view.dom.querySelector('.cm-panel.cm-search, .cm-search')).toBeNull()
  })

  it('waits until IME composition settles before applying queued editor requests', async () => {
    const originalRequestAnimationFrame = window.requestAnimationFrame
    const originalCancelAnimationFrame = window.cancelAnimationFrame
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 0)) as typeof window.requestAnimationFrame
    window.cancelAnimationFrame = ((handle: number) => window.clearTimeout(handle)) as typeof window.cancelAnimationFrame
    const onChange = vi.fn()
    const onEditConsumed = vi.fn()
    const onEditorViewChange = vi.fn()
    const onCompositionStateChange = vi.fn()
    root = createRoot(container)

    try {
      await act(async () => {
        root?.render(createElement(MarkdownEditor, {
          value: 'document',
          onChange,
          onEditConsumed,
          onEditorViewChange,
          onCompositionStateChange,
          documentKey: 'same-document',
        }))
      })
      const view = onEditorViewChange.mock.calls.map(([candidate]) => candidate).filter(Boolean).at(-1) as EditorView
      const request = { id: 'queued-request', documentKey: 'same-document', kind: 'insert' as const, text: ' !' }

      await act(async () => {
        view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
        root?.render(createElement(MarkdownEditor, {
          value: 'document',
          onChange,
          editRequest: request,
          onEditConsumed,
          onEditorViewChange,
          onCompositionStateChange,
          documentKey: 'same-document',
        }))
      })
      expect(view.state.doc.toString()).toBe('document')
      expect(onEditConsumed).not.toHaveBeenCalled()

      await act(async () => {
        const position = view.state.doc.length
        view.dispatch({ changes: { from: position, insert: ' 世界' }, selection: { anchor: position + ' 世界'.length } })
        view.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
        await new Promise((resolve) => window.setTimeout(resolve, 30))
      })

      expect(view.state.doc.toString()).toBe('document 世界 !')
      expect(onEditConsumed).toHaveBeenCalledWith(request.id)
      expect(onCompositionStateChange).toHaveBeenNthCalledWith(1, true)
      expect(onCompositionStateChange).toHaveBeenLastCalledWith(false)
    } finally {
      window.requestAnimationFrame = originalRequestAnimationFrame
      window.cancelAnimationFrame = originalCancelAnimationFrame
    }
  })
})
