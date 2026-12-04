import { StateField } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { Decoration, EditorView, type DecorationSet, WidgetType } from '@codemirror/view'
import type { BlockParser, MarkdownConfig } from '@lezer/markdown'
import { DecorationPlugin } from 'draftly/editor'
import { resolveWidgetRange } from 'draftly/lib'
import { isMap, parseDocument } from 'yaml'

type Summary = { title: string; date: string; tags: string[] }
type FrontMatterField = { decorations: DecorationSet; ranges: { from: number; to: number }[] }

function parseSummary(source: string): Summary | undefined {
  const document = parseDocument(source, { uniqueKeys: true })
  if (document.errors.length || !isMap(document.contents)) return undefined
  const title = document.get('title')
  const date = document.get('date')
  const tags = document.toJS() as Record<string, unknown>
  const rawTags = tags.tags
  const tagList = Array.isArray(rawTags) ? rawTags.map(String) : typeof rawTags === 'string' ? [rawTags] : []
  return {
    title: typeof title === 'string' ? title : '',
    date: typeof date === 'string' || date instanceof Date ? String(date) : '',
    tags: tagList,
  }
}

const frontMatterParser: BlockParser = {
  name: 'HexoFrontMatter',
  before: 'FencedCode',
  parse(cx, line) {
    if (cx.lineStart !== 0 || line.text.slice(line.pos).trim() !== '---') return false
    const yamlLines: string[] = []
    let end = -1
    while (cx.nextLine()) {
      const current = line.text.slice(line.pos)
      if (/^---[ \t]*$/.test(current)) {
        end = cx.lineStart + line.text.length
        cx.nextLine()
        break
      }
      yamlLines.push(current)
    }
    if (end < 0 || !parseSummary(yamlLines.join('\n'))) return false
    cx.addElement(cx.elt('HexoFrontMatter', 0, end))
    return true
  },
}

class FrontMatterWidget extends WidgetType {
  readonly summary: Summary
  readonly from: number
  readonly to: number
  readonly label: string

  constructor(summary: Summary, from: number, to: number, label: string) {
    super()
    this.summary = summary
    this.from = from
    this.to = to
    this.label = label
  }

  override eq(other: FrontMatterWidget) {
    return other.from === this.from && other.to === this.to && other.label === this.label && other.summary.title === this.summary.title && other.summary.date === this.summary.date && other.summary.tags.join('\0') === this.summary.tags.join('\0')
  }

  toDOM(view: EditorView) {
    const panel = document.createElement('div')
    panel.className = 'cm-hexo-frontmatter'
    panel.setAttribute('role', 'group')
    panel.setAttribute('aria-label', this.summary.title || this.label)
    const title = document.createElement('strong')
    title.className = 'cm-hexo-frontmatter__title'
    title.textContent = this.summary.title || this.label
    panel.appendChild(title)
    if (this.summary.date) {
      const date = document.createElement('span')
      date.className = 'cm-hexo-frontmatter__date'
      date.textContent = this.summary.date
      panel.appendChild(date)
    }
    for (const tag of this.summary.tags) {
      const chip = document.createElement('span')
      chip.className = 'cm-hexo-frontmatter__tag'
      chip.textContent = tag
      panel.appendChild(chip)
    }
    panel.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      const range = resolveWidgetRange(view, panel, ['HexoFrontMatter']) ?? { from: this.from, to: this.to }
      view.dispatch({ selection: { anchor: range.from, head: range.to }, scrollIntoView: true })
      view.focus()
    })
    return panel
  }

  override ignoreEvent(event: Event) {
    return event.type !== 'click'
  }
}

export class FrontMatterPlugin extends DecorationPlugin {
  readonly name = 'front-matter'
  readonly version = '1.0.0'
  readonly requiredNodes = ['HexoFrontMatter'] as const
  private readonly field: StateField<FrontMatterField>
  private readonly label: string

  constructor(label = 'YAML front matter') {
    super()
    this.label = label
    this.field = StateField.define({
      create: (state) => this.buildField(state),
      update: (value, transaction) => {
        if (transaction.docChanged || (this.selectionOverlaps(value.ranges, transaction.startState) !== this.selectionOverlaps(value.ranges, transaction.state))) return this.buildField(transaction.state)
        return value
      },
      provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
    })
  }

  override getExtensions() {
    return [this.field]
  }

  override getMarkdownConfig(): MarkdownConfig {
    return { defineNodes: [{ name: 'HexoFrontMatter', block: true }], parseBlock: [frontMatterParser] }
  }

  buildDecorations() {}

  private selectionOverlaps(ranges: FrontMatterField['ranges'], state: EditorState) {
    return ranges.some((range) => state.selection.ranges.some((selection) => selection.from <= range.to && selection.to >= range.from))
  }

  private buildField(state: EditorState): FrontMatterField {
    const blocks: { from: number; to: number; summary: Summary }[] = []
    syntaxTree(state).iterate({
      enter: (node) => {
        if (node.name !== 'HexoFrontMatter') return
        const raw = state.sliceDoc(node.from, node.to)
        const lines = raw.split(/\r?\n/).slice(1, -1)
        const summary = parseSummary(lines.join('\n'))
        if (summary) blocks.push({ from: node.from, to: node.to, summary })
      },
    })
    const ranges = blocks.map(({ from, to }) => ({ from, to }))
    const decorations = blocks.flatMap((block) => this.selectionOverlaps([block], state)
      ? []
      : [Decoration.replace({ widget: new FrontMatterWidget(block.summary, block.from, block.to, this.label), block: true }).range(block.from, block.to)])
    return { decorations: Decoration.set(decorations, true), ranges }
  }
}
