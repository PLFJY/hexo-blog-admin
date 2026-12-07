// @vitest-environment jsdom
import { forceParsing, syntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { DraftlyPlugin, type DecorationContext } from 'draftly/editor'
import { afterEach, expect, it } from 'vitest'
import { createMarkdownModeExtensions } from '../markdownModes'

let view: EditorView | undefined
afterEach(() => { view?.destroy(); view = undefined })

class CapturePlugin extends DraftlyPlugin {
  readonly name = 'capture'
  readonly version = '1.0.0'
  paragraphs: string[] = []
  treeLength = 0
  override buildDecorations(context: DecorationContext) {
    this.paragraphs = []
    this.treeLength = syntaxTree(context.view.state).length
    context.iterateVisible({ enter: (node) => {
      if (node.name === 'Paragraph') this.paragraphs.push(context.view.state.sliceDoc(node.from, node.to))
    } })
  }
}

it('visits unseen descendants of shared ancestors in every visible range exactly once', () => {
  const plugin = new CapturePlugin()
  const doc = 'First paragraph\n\nSecond paragraph\n\nThird paragraph'
  view = new EditorView({ parent: document.body, state: EditorState.create({ doc, extensions: createMarkdownModeExtensions('live', 'light', [plugin]) }) })
  Object.defineProperty(view, 'visibleRanges', { get: () => [
    { from: 0, to: 5 },
    { from: 7, to: doc.indexOf('Second') + 6 },
    { from: doc.indexOf('Third'), to: doc.length },
  ] })
  view.dispatch({ selection: view.state.selection })
  expect(plugin.paragraphs).toEqual(['First paragraph', 'Second paragraph', 'Third paragraph'])
})

it('rebuilds Draftly decorations when parsing advances without changing text or selection', () => {
  const plugin = new CapturePlugin()
  const doc = 'A paragraph with `code`.\n\n'.repeat(500)
  view = new EditorView({ parent: document.body, state: EditorState.create({ doc, extensions: createMarkdownModeExtensions('live', 'light', [plugin]) }) })
  expect(plugin.treeLength).toBeLessThan(doc.length)
  const before = view.state.selection
  expect(forceParsing(view, doc.length, 1000)).toBe(true)
  expect(plugin.treeLength).toBe(doc.length)
  expect(view.state.selection.eq(before)).toBe(true)
  expect(view.state.doc.toString()).toBe(doc)
})
