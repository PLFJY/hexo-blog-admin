// @vitest-environment jsdom

import { history, undo } from '@codemirror/commands'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { validateMermaidMarkdown } from '../lib/mermaidValidation'
import { serializeEditorDocument } from './document'
import {
  createDraftlyPlugins,
  createFluentEditorTheme,
  createMarkdownModeExtensions,
} from './markdownModes'

const originalMarkdown = [
  '# Heading',
  '',
  'Text with **bold** and `code`.',
  '',
  '|a|b|',
  '|-|-|',
  '|x|y|',
  '',
  '![Example](example/image.png)',
  '',
  '```mermaid',
  'graph TD; A-->B;',
  '```',
  '',
].join('\r\n')

const liveMarkdown = (plugins: ReturnType<typeof createDraftlyPlugins>) =>
  createMarkdownModeExtensions('live', 'light', plugins)

describe('Draftly editor extensions', () => {
  let view: EditorView | undefined

  beforeEach(() => {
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
    view?.destroy()
    view = undefined
    vi.restoreAllMocks()
  })

  it('keeps source, history, selection, table syntax and CRLF stable across mode and theme changes', async () => {
    const plugins = createDraftlyPlugins((src) => src)
    const mode = new Compartment()
    const theme = new Compartment()
    const state = EditorState.create({
      doc: originalMarkdown,
      extensions: [
        EditorState.lineSeparator.of('\r\n'),
        history(),
        mode.of(liveMarkdown(plugins)),
        theme.of(createFluentEditorTheme('light')),
      ],
    })
    view = new EditorView({ state, parent: document.body })

    const editorView = view
    const initialDoc = editorView.state.doc.toString()
    const serialize = () => serializeEditorDocument(editorView.state.doc, '\r\n')
    expect(serialize()).toBe(originalMarkdown)

    editorView.dispatch({ selection: { anchor: 4, head: 12 } })
    const selection = editorView.state.selection.main
    const insertionPosition = editorView.state.doc.length
    editorView.dispatch({ changes: { from: insertionPosition, insert: 'added' } })
    expect(editorView.state.doc.toString()).toBe(`${initialDoc}added`)

    editorView.dispatch({
      effects: [
        mode.reconfigure(createMarkdownModeExtensions('source', 'light', plugins)),
        theme.reconfigure(createFluentEditorTheme('dark')),
      ],
    })
    for (const [nextMode, nextTheme] of [
      ['split', 'light'],
      ['preview', 'dark'],
      ['live', 'light'],
    ] as const) {
      editorView.dispatch({
        effects: [
          mode.reconfigure(createMarkdownModeExtensions(nextMode, nextTheme, plugins)),
          theme.reconfigure(createFluentEditorTheme(nextTheme)),
        ],
      })
    }

    await new Promise((resolve) => window.setTimeout(resolve, 20))

    expect(view).toBe(editorView)
    expect(serialize()).toBe(`${originalMarkdown}added`)
    expect(editorView.state.selection.main).toEqual(selection)
    expect(editorView.dom.querySelector('.cm-draftly-image')).toBeNull()
    expect(undo(editorView)).toBe(true)
    expect(serialize()).toBe(originalMarkdown)
    expect(editorView.state.selection.main).toEqual(selection)
  })

  it('creates isolated Draftly plugin instances for each editor', () => {
    const first = createDraftlyPlugins((src) => src)
    const second = createDraftlyPlugins((src) => src)

    expect(first).not.toBe(second)
    expect(first[0]).not.toBe(second[0])
  })

  it('validates Mermaid fences independently of a mounted Markdown preview', async () => {
    expect(await validateMermaidMarkdown('# No chart')).toEqual([])

    const errors = await validateMermaidMarkdown('```mermaid\nnot a diagram\n```')
    expect(errors).toHaveLength(1)
    expect(errors[0]?.line).toBe(1)
  })
})
