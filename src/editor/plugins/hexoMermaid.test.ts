// @vitest-environment jsdom

import { EditorState } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it } from 'vitest'
import { createDraftlyPlugins, createMarkdownModeExtensions } from '../markdownModes'
import { HexoMermaidPlugin } from './hexoMermaid'

const labels = {
  renderingLabel: 'Rendering Mermaid diagram',
  syntaxErrorLabel: 'Invalid Mermaid syntax',
  renderErrorLabel: 'Mermaid rendering failed',
  diagramLabel: 'Mermaid diagram',
}

describe('Hexo Mermaid parser adapter', () => {
  let view: EditorView | undefined

  afterEach(() => {
    view?.destroy()
    view = undefined
  })

  it('recognizes backtick and tilde Mermaid fences inside blockquotes without editing source', () => {
    const source = '> ~~~~mermaid\n> graph TD\n> A-->B\n> ~~~~\n\n```mermaid\ngraph LR\nA-->B\n```'
    const plugins = [...createDraftlyPlugins((src) => src), new HexoMermaidPlugin(labels)]
    view = new EditorView({
      state: EditorState.create({ doc: source, extensions: [createMarkdownModeExtensions('live', 'light', plugins)] }),
      parent: document.body,
    })

    const tree = syntaxTree(view.state).toString()
    expect(tree.match(/\bMermaidBlock\b/g)).toHaveLength(2)
    expect(view.state.doc.toString()).toBe(source)
  })

  it('leaves Mermaid examples inside an ordinary code fence as code', () => {
    const source = '````markdown\n```mermaid\ngraph TD\n```\n````'
    const plugins = [...createDraftlyPlugins((src) => src), new HexoMermaidPlugin(labels)]
    view = new EditorView({
      state: EditorState.create({ doc: source, extensions: [createMarkdownModeExtensions('live', 'light', plugins)] }),
      parent: document.body,
    })

    expect(syntaxTree(view.state).toString()).not.toContain('MermaidBlock')
    expect(view.state.doc.toString()).toBe(source)
  })
})
