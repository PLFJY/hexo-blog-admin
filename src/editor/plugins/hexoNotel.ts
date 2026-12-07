import { DecorationPlugin } from 'draftly/editor'
import { StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { Decoration, EditorView, type DecorationSet, WidgetType } from '@codemirror/view'
import type { BlockParser, MarkdownConfig } from '@lezer/markdown'
import { resolveWidgetRange } from 'draftly/lib'
import { sanitizeMarkdownHtml } from '../../lib/markdownSanitizer'
import type { ResolvedMarkdownResourceUrl } from '../../lib/markdownResource'
import { containBlockWidget, observeWidgetSize, requestWidgetMeasure } from './widgetMeasure'
import { refreshMarkdownBlockDecorations } from './markdownParseRefresh'

const opening = /^\{%\s*notel\s+([a-z][a-z0-9-]{0,31})\s+([a-z][a-z0-9-]{0,63})\s+(.+?)\s*%\}$/i
const closing = /^\{%\s*endnotel\s*%\}$/i
const fenceStart = /^ {0,3}(`{3,}|~{3,})/

function parseNotel(cx: Parameters<NonNullable<BlockParser['parse']>>[0], line: Parameters<NonNullable<BlockParser['parse']>>[1]) {
  const open = line.text.slice(line.pos).trim().match(opening)
  if (!open) return false
  const start = cx.lineStart
  let fence: { character: string; length: number } | undefined
  let end = -1
  while (cx.nextLine()) {
    const text = line.text.trim()
    if (fence) {
      const closeFence = new RegExp(`^${fence.character}{${fence.length},}\\s*$`)
      if (closeFence.test(text)) fence = undefined
      continue
    }
    const fenceMatch = line.text.match(fenceStart)
    if (fenceMatch) {
      fence = { character: fenceMatch[1]![0]!, length: fenceMatch[1]!.length }
      continue
    }
    if (closing.test(text)) {
      end = cx.lineStart + line.text.length
      cx.nextLine()
      break
    }
  }
  if (end < 0) return false
  cx.addElement(cx.elt('HexoNotel', start, end))
  return true
}

const notelParser: BlockParser = { name: 'HexoNotel', before: 'FencedCode', parse: parseNotel }
type NotelFieldValue = { decorations: DecorationSet; ranges: { from: number; to: number }[] }
const notelWidgetCleanups = new WeakMap<HTMLElement, () => void>()

type ResourceResolver = (src: string) => ResolvedMarkdownResourceUrl

class HexoNotelWidget extends WidgetType {
  readonly source: string
  readonly title: string
  readonly color: string
  readonly resolveResource: ResourceResolver

  constructor(source: string, title: string, color: string, resolveResource: ResourceResolver) {
    super()
    this.source = source
    this.title = title
    this.color = color
    this.resolveResource = resolveResource
  }

  override eq(other: HexoNotelWidget) {
    return other.source === this.source && other.title === this.title && other.color === this.color && other.resolveResource === this.resolveResource
  }

  override get estimatedHeight() {
    return 96
  }

  toDOM(view: EditorView) {
    const aside = document.createElement('aside')
    aside.className = `cm-hexo-notel cm-hexo-notel--${this.color}`
    aside.setAttribute('role', 'note')
    aside.setAttribute('aria-label', this.title)
    const header = document.createElement('header')
    const icon = document.createElement('span')
    icon.className = 'cm-hexo-notel__icon'
    icon.setAttribute('aria-hidden', 'true')
    icon.textContent = 'ⓘ'
    const title = document.createElement('strong')
    title.textContent = this.title
    header.appendChild(icon)
    header.appendChild(title)
    const body = document.createElement('div')
    body.className = 'cm-hexo-notel__body'
    body.textContent = this.source
    aside.appendChild(header)
    aside.appendChild(body)
    const onClick = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('a')) return
      event.preventDefault()
      event.stopPropagation()
      const range = resolveWidgetRange(view, aside, ['HexoNotel'])
      if (!range) return
      view.dispatch({ selection: { anchor: range.from, head: range.to }, scrollIntoView: true })
      view.focus()
    }
    aside.addEventListener('click', onClick)
    const dom = containBlockWidget(aside)
    const measureCleanup = observeWidgetSize(view, dom)
    notelWidgetCleanups.set(dom, () => {
      aside.removeEventListener('click', onClick)
      measureCleanup()
    })
    void import('../../lib/markdownRenderer').then(({ createMarkdownRenderer }) => {
      if (!aside.isConnected) return
      const renderer = createMarkdownRenderer(this.resolveResource, {
        publicAsset: 'Public asset',
        mermaidRendering: 'Rendering diagram',
      }, { html: false })
      const trustedBlobUrls = new Set<string>()
      body.innerHTML = sanitizeMarkdownHtml(renderer.render(this.source, { trustedBlobUrls }), trustedBlobUrls)
      if (aside.isConnected) requestWidgetMeasure(view)
    }).catch((error: unknown) => {
      if (!aside.isConnected) return
      aside.classList.add('cm-hexo-notel--render-error')
      body.textContent = this.source
      console.error('Unable to render Hexo note body', error)
      requestWidgetMeasure(view)
    })
    return dom
  }

  override destroy(element: HTMLElement) {
    notelWidgetCleanups.get(element)?.()
    notelWidgetCleanups.delete(element)
  }

  override ignoreEvent(event: Event) {
    return event.type !== 'click'
  }
}

export class HexoNotelPlugin extends DecorationPlugin {
  readonly name = 'hexo-notel'
  readonly version = '1.0.0'
  readonly requiredNodes = ['HexoNotel'] as const
  private readonly resolveResource: ResourceResolver
  private readonly decorationField: StateField<NotelFieldValue>
  private readonly refreshEffect = StateEffect.define<void>()

  constructor(resolveResource: ResourceResolver) {
    super()
    this.resolveResource = resolveResource
    this.decorationField = StateField.define<NotelFieldValue>({
      create: (state) => this.computeDecorations(state),
      update: (value, transaction) => {
        if (transaction.docChanged || transaction.effects.some((effect) => effect.is(this.refreshEffect) || effect.is(refreshMarkdownBlockDecorations))) {
          return this.computeDecorations(transaction.state)
        }
        if (transaction.startState.selection.eq(transaction.state.selection) || this.activeRangeIndexes(value.ranges, transaction.startState.selection.ranges) === this.activeRangeIndexes(value.ranges, transaction.state.selection.ranges)) {
          return value
        }
        return this.computeDecorations(transaction.state)
      },
      provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
    })
  }

  override getExtensions(): Extension[] {
    return [this.decorationField]
  }

  getMarkdownConfig(): MarkdownConfig {
    return { defineNodes: [{ name: 'HexoNotel', block: true }], parseBlock: [notelParser] }
  }

  buildDecorations() {}

  private activeRangeIndexes(ranges: { from: number; to: number }[], selection: readonly { from: number; to: number }[]) {
    return ranges.flatMap((range, index) => selection.some((item) => item.from <= range.to && item.to >= range.from) ? [index] : []).join(',')
  }

  private computeDecorations(state: EditorState) {
    const blocks: { from: number; to: number; title: string; color: string; html: string }[] = []
    syntaxTree(state).iterate({
      enter: (node) => {
        if (node.name !== 'HexoNotel') return
        const source = state.sliceDoc(node.from, node.to)
        const lines = source.split(/\r?\n/)
        const open = lines[0]?.trim().match(opening)
        if (!open || !closing.test(lines.at(-1)?.trim() ?? '')) return
        const color = open[1]!.toLowerCase()
        const title = open[3]!.trim()
        blocks.push({ from: node.from, to: node.to, title, color, html: lines.slice(1, -1).join('\n') })
      },
    })
    const ranges = blocks.map(({ from, to }) => ({ from, to }))
    const decorations = blocks.flatMap((block, index) => this.activeRangeIndexes([ranges[index]!], state.selection.ranges)
      ? []
      : [Decoration.replace({ widget: new HexoNotelWidget(block.html, block.title, block.color, this.resolveResource), block: true }).range(block.from, block.to)])
    return { decorations: Decoration.set(decorations, true), ranges }
  }
}
