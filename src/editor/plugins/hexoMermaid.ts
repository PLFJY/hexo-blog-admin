import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import type { BlockParser, MarkdownConfig } from '@lezer/markdown'
import { MermaidPlugin } from 'draftly/plugins/mermaid'
import { resolveWidgetRange } from 'draftly/lib'
import { ThemeEnum, type DecorationContext } from 'draftly/editor'
import { validateAndRenderMermaid, type MermaidTheme } from '../../lib/mermaidService'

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

class MermaidWidget extends WidgetType {
  private disposed = false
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

  override destroy() {
    this.disposed = true
  }

  toDOM(view: EditorView) {
    const element = document.createElement('div')
    element.className = 'cm-hexo-mermaid'
    element.setAttribute('role', 'img')
    element.setAttribute('aria-label', this.labels.diagramLabel)
    element.textContent = this.labels.renderingLabel
    void validateAndRenderMermaid(this.source, this.theme).then((result) => {
      if (this.disposed || !element.isConnected) return
      if (result.failure) {
        element.classList.add('cm-hexo-mermaid--error')
        element.setAttribute('role', 'alert')
        element.textContent = `${result.failure.kind === 'syntax' ? this.labels.syntaxErrorLabel : this.labels.renderErrorLabel}: ${result.failure.message}`
      } else {
        element.innerHTML = result.svg
        element.classList.add('cm-hexo-mermaid--ready')
      }
    })
    element.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      const range = resolveWidgetRange(view, element, ['MermaidBlock']) ?? { from: this.from, to: this.to }
      view.dispatch({ selection: { anchor: range.from, head: range.to }, scrollIntoView: true })
      view.focus()
    })
    return element
  }

  override ignoreEvent(event: Event) {
    return event.type !== 'click'
  }
}

export class HexoMermaidPlugin extends MermaidPlugin {
  override readonly name = 'mermaid'
  private readonly labels: MermaidLabels

  constructor(labels: MermaidLabels) {
    super()
    this.labels = labels
  }

  override getMarkdownConfig(): MarkdownConfig {
    const upstream = super.getMarkdownConfig()
    return {
      ...upstream,
      parseBlock: [mermaidParser, ...(upstream.parseBlock ?? []).filter((parser) => parser.name !== 'MermaidBlock')],
    }
  }

  override buildDecorations(ctx: DecorationContext) {
    const { view, decorations } = ctx
    const theme = this.context?.config.theme === ThemeEnum.DARK ? 'dark' : 'default'
    ctx.iterateVisible({
      enter: (node) => {
        if (node.name !== 'MermaidBlock' || ctx.selectionOverlapsRange(node.from, node.to)) return
        const source = view.state.sliceDoc(node.from, node.to)
        const lines = source.split(/\r?\n/)
        const definition = lines.slice(1, -1).join('\n').trim()
        decorations.push(Decoration.mark({ class: 'cm-hexo-mermaid-source-hidden' }).range(node.from, node.to))
        decorations.push(Decoration.widget({ widget: new MermaidWidget(definition, theme, node.from, node.to, this.labels), side: 1 }).range(node.to))
      },
    })
  }
}
