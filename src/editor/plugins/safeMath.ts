import { syntaxTree } from '@codemirror/language'
import { StateField, type EditorState, type Extension } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { MathPlugin } from 'draftly/plugins/math'
import katex from 'katex'
import { resolveWidgetRange } from 'draftly/lib'
import { observeWidgetSize } from './widgetMeasure'
import { refreshMarkdownBlockDecorations } from './markdownParseRefresh'

type MathRange = { from: number; to: number; latex: string; block: boolean }
type MathFieldValue = { ranges: MathRange[]; active: string; decorations: DecorationSet }
const mathWidgetCleanups = new WeakMap<HTMLElement, () => void>()

class SafeMathWidget extends WidgetType {
  readonly latex: string
  readonly block: boolean
  readonly from: number
  readonly to: number

  constructor(latex: string, block: boolean, from: number, to: number) {
    super()
    this.latex = latex
    this.block = block
    this.from = from
    this.to = to
  }

  override eq(other: SafeMathWidget) {
    return other.latex === this.latex && other.block === this.block
  }

  override get estimatedHeight() {
    return this.block ? 84 : 24
  }

  toDOM(view: EditorView) {
    const element = document.createElement(this.block ? 'div' : 'span')
    element.className = this.block
      ? 'cm-draftly-math-rendered cm-draftly-math-rendered-block'
      : 'cm-draftly-math-rendered cm-draftly-math-rendered-inline'
    element.style.cursor = 'pointer'
    try {
      element.innerHTML = katex.renderToString(this.latex, {
        displayMode: this.block,
        throwOnError: false,
        trust: false,
      })
    } catch (error) {
      element.classList.add('cm-draftly-math-error')
      element.setAttribute('role', 'alert')
      element.textContent = error instanceof Error ? error.message : 'Math rendering failed'
    }
    const onClick = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
      const range = resolveWidgetRange(view, element, [this.block ? 'MathBlock' : 'InlineMath']) ?? { from: this.from, to: this.to }
      view.dispatch({ selection: { anchor: range.from, head: range.to }, scrollIntoView: true })
      view.focus()
    }
    element.addEventListener('click', onClick)
    const measureCleanup = observeWidgetSize(view, element)
    mathWidgetCleanups.set(element, () => {
      element.removeEventListener('click', onClick)
      measureCleanup()
    })
    return element
  }

  override destroy(element: HTMLElement) {
    mathWidgetCleanups.get(element)?.()
    mathWidgetCleanups.delete(element)
  }

  override ignoreEvent(event: Event) {
    return event.type !== 'click'
  }
}

/** Use Draftly's parser, theme, key handling and preview renderer with direct CM layout decorations. */
export class SafeMathPlugin extends MathPlugin {
  private readonly field: StateField<MathFieldValue>

  constructor() {
    super()
    this.field = StateField.define({
      create: (state) => this.buildField(state, this.readRanges(state)),
      update: (value, transaction) => {
        if (transaction.docChanged || transaction.reconfigured || transaction.effects.some((effect) => effect.is(refreshMarkdownBlockDecorations))) return this.buildField(transaction.state, this.readRanges(transaction.state))
        if (transaction.startState.selection.eq(transaction.state.selection)) return value
        const active = this.activeRanges(transaction.state, value.ranges)
        return active === value.active ? value : this.buildField(transaction.state, value.ranges)
      },
      provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
    })
  }

  override getExtensions(): Extension[] {
    return [...super.getExtensions(), this.field]
  }

  override buildDecorations(): void {}

  private readRanges(state: EditorState): MathRange[] {
    const tree = syntaxTree(state)
    const ranges: MathRange[] = []
    tree.iterate({
      enter: (node) => {
        if (node.name !== 'InlineMath' && node.name !== 'MathBlock') return
        const source = state.sliceDoc(node.from, node.to)
        const block = node.name === 'MathBlock'
        const lines = source.split(/\r?\n/)
        const latex = block
          ? lines.length > 1 ? lines.slice(1, -1).join('\n').trim() : source.slice(2, -2).trim()
          : source.slice(1, -1)
        const firstLine = state.doc.lineAt(node.from)
        const lastLine = state.doc.lineAt(Math.max(node.from, node.to - 1))
        ranges.push({
          from: block ? firstLine.from : node.from,
          to: block && node.to > lastLine.to ? node.to : block ? lastLine.to : node.to,
          latex,
          block,
        })
      },
    })
    return ranges
  }

  private activeRanges(state: EditorState, ranges: MathRange[]) {
    return ranges.filter((item) => state.selection.ranges.some((range) => range.empty
      ? range.head >= item.from && range.head <= item.to
      : range.from < item.to && range.to > item.from)).map((item) => `${item.from}:${item.to}`).join(',')
  }

  private buildField(state: EditorState, ranges: MathRange[]): MathFieldValue {
    const active = this.activeRanges(state, ranges)
    const activeSet = new Set(active ? active.split(',') : [])
    const decorations = Decoration.set(ranges.flatMap((item) => {
      if (activeSet.has(`${item.from}:${item.to}`)) {
        if (item.block) {
          const firstLine = state.doc.lineAt(item.from)
          const lastLine = state.doc.lineAt(Math.max(item.from, item.to - 1))
          return Array.from({ length: lastLine.number - firstLine.number + 1 }, (_, index) =>
            Decoration.line({ class: 'cm-draftly-math-block' }).range(state.doc.line(firstLine.number + index).from))
        }
        return [Decoration.mark({ class: 'cm-draftly-math-inline' }).range(item.from, item.to)]
      }
      const widget = new SafeMathWidget(item.latex, item.block, item.from, item.to)
      return item.block
        ? [Decoration.replace({ widget, block: true }).range(item.from, item.to)]
        : [Decoration.replace({ widget }).range(item.from, item.to)]
    }), true)
    return { ranges, active, decorations }
  }
}
