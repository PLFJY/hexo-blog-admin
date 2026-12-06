// @vitest-environment jsdom

import { EditorState } from '@codemirror/state'
import { forceParsing } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it } from 'vitest'
import { createDraftlyPlugins, createMarkdownModeExtensions } from '../markdownModes'
import { refreshMarkdownBlockDecorations } from './markdownParseRefresh'
import { StableTablePlugin } from './stableTable'

describe('StableTablePlugin', () => {
  let view: EditorView | undefined

  afterEach(() => {
    view?.destroy()
    view = undefined
  })

  function mount(source: string) {
    const plugins = createDraftlyPlugins((src) => src)
    const table = plugins.find((plugin): plugin is StableTablePlugin => plugin instanceof StableTablePlugin)
    if (!table) throw new Error('StableTablePlugin was not registered')
    view = new EditorView({
      state: EditorState.create({ doc: source, extensions: [createMarkdownModeExtensions('live', 'light', plugins)] }),
      parent: document.body,
    })
    forceParsing(view, view.state.doc.length, 10_000)
    view.dispatch({ effects: refreshMarkdownBlockDecorations.of(undefined) })
    table.onViewReady(view)
    return { table, view }
  }

  it('decorates legal GFM rows without leading or trailing pipes and keeps the source unchanged', () => {
    const source = 'Name | Value\n:--- | ---:\nA | 1\nB | 2'
    const { view: editor } = mount(source)

    expect(editor.dom.querySelectorAll('.cm-draftly-table-row')).toHaveLength(4)
    expect(editor.dom.querySelectorAll('.cm-draftly-table-cell')).toHaveLength(6)
    expect(editor.state.doc.toString()).toBe(source)
  })

  it('supports one-column tables, irregular spacing, escaped pipes, inline code, and line breaks', () => {
    const singleColumn = mount('| Value |\n| :---: |\n| only |')
    expect(singleColumn.view.dom.querySelectorAll('.cm-draftly-table-cell')).toHaveLength(2)
    expect(singleColumn.view.state.doc.toString()).toBe('| Value |\n| :---: |\n| only |')

    singleColumn.view.destroy()
    view = undefined

    const source = ' A \\| B  |  `code`<br>next  \n---|---\nx | y'
    const editor = mount(source).view
    expect(editor.dom.querySelectorAll('.cm-draftly-table-cell')).toHaveLength(4)
    expect(editor.state.doc.toString()).toBe(source)
  })

  it('does not treat pipes inside inline code as cell separators', () => {
    const source = 'Name | Value\n---|---\n`a|b` | outside'
    const editor = mount(source).view

    expect(editor.dom.querySelectorAll('.cm-draftly-table-cell')).toHaveLength(4)
    expect(editor.state.doc.toString()).toBe(source)
  })

  it('leaves incomplete table syntax as source and does not rewrite it', () => {
    const source = 'Name | Value\nA | 1'
    const { view: editor } = mount(source)
    expect(editor.dom.querySelector('.cm-draftly-table-row')).toBeNull()
    expect(editor.state.doc.toString()).toBe(source)
  })

  it('adds rows and columns only after the user activates the explicit controls', () => {
    const source = 'Name | Value\n---|---\nA | 1'
    const { view: editor } = mount(source)
    editor.dom.querySelector<HTMLButtonElement>('.cm-draftly-table-control-column')?.click()
    expect(editor.state.doc.toString()).toBe('Name | Value | |\n---|--- | ---\nA | 1 | |')
    editor.dom.querySelector<HTMLButtonElement>('.cm-draftly-table-control-row')?.click()
    expect(editor.state.doc.lines).toBe(4)
  })

  it('adds a column to a one-column table', () => {
    const source = '| Value |\n| --- |\n| only |'
    const editor = mount(source).view
    editor.dom.querySelector<HTMLButtonElement>('.cm-draftly-table-control-column')?.click()

    expect(editor.state.doc.toString()).toBe('| Value | |\n| --- | ---|\n| only | |')
  })
})
