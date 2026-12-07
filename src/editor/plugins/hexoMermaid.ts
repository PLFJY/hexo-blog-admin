import { syntaxTree } from '@codemirror/language'
import { StateField, type EditorState } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import type { BlockParser, MarkdownConfig } from '@lezer/markdown'
import { MermaidPlugin } from 'draftly/plugins/mermaid'
import { resolveWidgetRange } from 'draftly/lib'
import { validateAndRenderMermaid, type MermaidTheme } from '../../lib/mermaidService'
import { containBlockWidget, observeWidgetSize } from './widgetMeasure'
import { refreshMarkdownBlockDecorations } from './markdownParseRefresh'

const fenceOpening = /^ {0,3}(`{3,}|~{3,})[ \t]*mermaid(?:[ \t].*)?$/i
export type MermaidLabels = {
  renderingLabel: string
  syntaxErrorLabel: string
  renderErrorLabel: string
  diagramLabel: string
}

const mermaidParser: BlockParser = {
  name: 'HexoMermaidFence',
  before: 'FencedCode',
  parse(cx, line) {
    const open = line.text.slice(line.pos).match(fenceOpening)
    if (!open) return false
    const fence = open[1]!
    const marker = fence[0]!
    const length = fence.length
    const start = cx.lineStart
    const rest = line.text.slice(line.pos)
    const openStart = cx.lineStart + line.pos + rest.indexOf(fence)
    const openMarkerEnd = cx.lineStart + line.pos + rest.toLowerCase().indexOf('mermaid', fence.length) + 'mermaid'.length
    let end = -1
    let closeStart = -1
    let closeFenceLength = length
    while (cx.nextLine()) {
      const candidate = line.text.slice(line.pos).trim()
      const close = candidate.match(/^(`+|~+)[ \t]*$/)
      if (!close || close[1]![0] !== marker || close[1]!.length < length) continue
      closeStart = cx.lineStart + line.text.indexOf(close[1]!, line.pos)
      end = cx.lineStart + line.text.length
      closeFenceLength = close[1]!.length
      cx.nextLine()
      break
    }
    if (end < 0) return false
    cx.addElement(cx.elt('MermaidBlock', start, end, [
      cx.elt('MermaidBlockMark', openStart, openMarkerEnd),
      cx.elt('MermaidBlockMark', closeStart, closeStart + closeFenceLength),
    ]))
    return true
  },
}

type MermaidBlockRange = { from: number; to: number; source: string; definition: string }
type MermaidFieldValue = { blocks: MermaidBlockRange[]; active: string; decorations: DecorationSet }
const mermaidWidgetCleanups = new WeakMap<HTMLElement, () => void>()

class MermaidWidget extends WidgetType {
  readonly source: string
  readonly theme: MermaidTheme
  readonly from: number
  readonly to: number
  readonly labels: MermaidLabels

  constructor(source: string, theme: MermaidTheme, from: number, to: number, labels: MermaidLabels) {
    super()
    this.source = source
    this.theme = theme
    this.from = from
    this.to = to
    this.labels = labels
  }

  override eq(other: MermaidWidget) {
    return other.source === this.source && other.theme === this.theme
  }

  override get estimatedHeight() {
    return 120
  }

  override destroy(element: HTMLElement) {
    mermaidWidgetCleanups.get(element)?.()
    mermaidWidgetCleanups.delete(element)
  }

  toDOM(view: EditorView) {
    const element = document.createElement('div')
    element.className = 'cm-hexo-mermaid'
    element.setAttribute('role', 'img')
    element.setAttribute('aria-label', this.labels.diagramLabel)
    element.textContent = this.labels.renderingLabel
    const dom = containBlockWidget(element)
    const measureCleanup = observeWidgetSize(view, dom)
    void validateAndRenderMermaid(this.source, this.theme).then((result) => {
      if (!element.isConnected) return
      if (result.failure) {
        element.classList.add('cm-hexo-mermaid--error')
        element.setAttribute('role', 'alert')
        element.textContent = `${result.failure.kind === 'syntax' ? this.labels.syntaxErrorLabel : this.labels.renderErrorLabel}: ${result.failure.message}`
      } else {
        element.innerHTML = result.svg
        element.classList.add('cm-hexo-mermaid--ready')
      }
    })
    const onClick = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
      const range = resolveWidgetRange(view, element, ['MermaidBlock']) ?? { from: this.from, to: this.to }
      view.dispatch({ selection: { anchor: range.from, head: range.to }, scrollIntoView: true })
      view.focus()
    }
    element.addEventListener('click', onClick)
    mermaidWidgetCleanups.set(dom, () => {
      measureCleanup()
      element.removeEventListener('click', onClick)
    })
    return dom
  }

  override ignoreEvent(event: Event) {
    return event.type !== 'click'
  }
}

export class HexoMermaidPlugin extends MermaidPlugin {
  override readonly name = 'mermaid'
  private readonly labels: MermaidLabels
  private mermaidTheme: MermaidTheme = 'default'
  private readonly field: StateField<MermaidFieldValue>

  constructor(labels: MermaidLabels) {
    super()
    this.labels = labels
    this.field = StateField.define({
      create: (state) => this.buildField(state, this.readBlocks(state)),
      update: (value, transaction) => {
        if (transaction.docChanged || transaction.reconfigured || transaction.effects.some((effect) => effect.is(refreshMarkdownBlockDecorations))) return this.buildField(transaction.state, this.readBlocks(transaction.state))
        if (transaction.startState.selection.eq(transaction.state.selection)) return value
        const active = this.activeBlockKey(transaction.state, value.blocks)
        return active === value.active ? value : this.buildField(transaction.state, value.blocks)
      },
      provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
    })
  }

  configureTheme(theme: MermaidTheme) {
    this.mermaidTheme = theme
  }

  override getExtensions() {
    return [this.field]
  }

  override buildDecorations(): void {}

  override getMarkdownConfig(): MarkdownConfig {
    const upstream = super.getMarkdownConfig()
    return {
      ...upstream,
      parseBlock: [mermaidParser, ...(upstream.parseBlock ?? []).filter((parser) => parser.name !== 'MermaidBlock')],
    }
  }

  private readBlocks(state: EditorState): MermaidBlockRange[] {
    const tree = syntaxTree(state)
    const blocks: MermaidBlockRange[] = []
    tree.iterate({
      enter: (node) => {
        if (node.name !== 'MermaidBlock' || node.to <= node.from) return
        const source = state.sliceDoc(node.from, node.to)
        const lines = source.split(/\r?\n/)
        const firstLine = state.doc.lineAt(node.from)
        const lastLine = state.doc.lineAt(Math.max(node.from, node.to - 1))
        blocks.push({
          from: firstLine.from,
          to: node.to > lastLine.to ? node.to : lastLine.to,
          source,
          definition: lines.slice(1, -1).join('\n').trim(),
        })
      },
    })
    return blocks
  }

  private activeBlockKey(state: EditorState, blocks: MermaidBlockRange[]) {
    return blocks.filter((block) => state.selection.ranges.some((range) => range.empty
      ? range.head >= block.from && range.head <= block.to
      : range.from < block.to && range.to > block.from)).map((block) => `${block.from}:${block.to}`).join(',')
  }

  private buildField(state: EditorState, blocks: MermaidBlockRange[]): MermaidFieldValue {
    const active = this.activeBlockKey(state, blocks)
    const activeRanges = new Set(active ? active.split(',') : [])
    const decorations = Decoration.set(blocks.flatMap((block) => activeRanges.has(`${block.from}:${block.to}`)
      ? []
      : [Decoration.replace({ widget: new MermaidWidget(block.definition, this.mermaidTheme, block.from, block.to, this.labels), block: true }).range(block.from, block.to)]), true)
    return { blocks, active, decorations }
  }
}
