import { StateField } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { Decoration, EditorView, type DecorationSet, WidgetType } from '@codemirror/view'
import type { BlockParser, MarkdownConfig } from '@lezer/markdown'
import { DecorationPlugin } from 'draftly/editor'
import { resolveWidgetRange } from 'draftly/lib'
import { isMap, parseDocument } from 'yaml'
import { refreshMarkdownBlockDecorations } from './markdownParseRefresh'
import { containBlockWidget, observeWidgetSize } from './widgetMeasure'

type Summary = { title: string; date: string; updated: string; tags: string[]; categories: string[]; published?: boolean }
type FrontMatterLabels = { frontMatter: string; date: string; updated: string; tags: string; categories: string; published: string; unpublished: string }
type FrontMatterField = { decorations: DecorationSet; ranges: { from: number; to: number }[] }
const frontMatterWidgetCleanups = new WeakMap<HTMLElement, () => void>()

const defaultLabels: FrontMatterLabels = {
  frontMatter: 'YAML front matter',
  date: 'Date',
  updated: 'Updated',
  tags: 'Tags',
  categories: 'Categories',
  published: 'Published',
  unpublished: 'Unpublished',
}

function parseSummary(source: string): Summary | undefined {
  const document = parseDocument(source, { uniqueKeys: true })
  if (document.errors.length || !isMap(document.contents)) return undefined
  const title = document.get('title')
  const metadata = document.toJS() as Record<string, unknown>
  const displayValue = (value: unknown) => value instanceof Date
    ? value.toISOString().slice(0, 10)
    : typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''
  const listValue = (value: unknown) => Array.isArray(value) ? value.map(displayValue).filter(Boolean) : displayValue(value) ? [displayValue(value)] : []
  return {
    title: typeof title === 'string' ? title : '',
    date: displayValue(metadata.date),
    updated: displayValue(metadata.updated),
    tags: listValue(metadata.tags),
    categories: listValue(metadata.categories),
    published: typeof metadata.published === 'boolean' ? metadata.published : metadata.published === undefined ? true : undefined,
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

function readFrontMatterBlocks(state: EditorState) {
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
  return blocks
}

export function getFrontMatterRange(state: EditorState) {
  const block = readFrontMatterBlocks(state)[0]
  return block ? { from: block.from, to: block.to } : undefined
}

class FrontMatterWidget extends WidgetType {
  readonly summary: Summary
  readonly from: number
  readonly to: number
  readonly labels: FrontMatterLabels

  constructor(summary: Summary, from: number, to: number, labels: FrontMatterLabels) {
    super()
    this.summary = summary
    this.from = from
    this.to = to
    this.labels = labels
  }

  override eq(other: FrontMatterWidget) {
    return other.from === this.from && other.to === this.to && other.labels === this.labels && other.summary.title === this.summary.title && other.summary.date === this.summary.date && other.summary.updated === this.summary.updated && other.summary.published === this.summary.published && other.summary.tags.join('\0') === this.summary.tags.join('\0') && other.summary.categories.join('\0') === this.summary.categories.join('\0')
  }

  override get estimatedHeight() {
    return 76
  }

  toDOM(view: EditorView) {
    const panel = document.createElement('div')
    panel.className = 'cm-hexo-frontmatter'
    panel.setAttribute('role', 'group')
    panel.setAttribute('aria-label', this.summary.title || this.labels.frontMatter)
    const title = document.createElement('strong')
    title.className = 'cm-hexo-frontmatter__title'
    title.textContent = this.summary.title || this.labels.frontMatter
    panel.appendChild(title)
    if (this.summary.date) {
      const date = document.createElement('span')
      date.className = 'cm-hexo-frontmatter__date'
      date.textContent = `${this.labels.date}: ${this.summary.date}`
      panel.appendChild(date)
    }
    if (this.summary.updated) {
      const updated = document.createElement('span')
      updated.className = 'cm-hexo-frontmatter__date'
      updated.textContent = `${this.labels.updated}: ${this.summary.updated}`
      panel.appendChild(updated)
    }
    for (const [label, values] of [[this.labels.tags, this.summary.tags], [this.labels.categories, this.summary.categories]] as const) {
      for (const value of values) {
        const chip = document.createElement('span')
        chip.className = 'cm-hexo-frontmatter__tag'
        chip.textContent = `${label}: ${value}`
        panel.appendChild(chip)
      }
    }
    if (this.summary.published !== undefined) {
      const published = document.createElement('span')
      published.className = 'cm-hexo-frontmatter__tag'
      published.textContent = this.summary.published ? this.labels.published : this.labels.unpublished
      panel.appendChild(published)
    }
    const onClick = (event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const range = resolveWidgetRange(view, panel, ['HexoFrontMatter']) ?? { from: this.from, to: this.to }
      view.dispatch({ selection: { anchor: range.from, head: range.to }, scrollIntoView: true })
      view.focus()
    }
    panel.addEventListener('click', onClick)
    const dom = containBlockWidget(panel)
    const cleanupMeasure = observeWidgetSize(view, dom)
    frontMatterWidgetCleanups.set(dom, () => {
      panel.removeEventListener('click', onClick)
      cleanupMeasure()
    })
    return dom
  }

  override destroy(dom: HTMLElement) {
    frontMatterWidgetCleanups.get(dom)?.()
    frontMatterWidgetCleanups.delete(dom)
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
  private readonly labels: FrontMatterLabels

  constructor(labels: FrontMatterLabels = defaultLabels) {
    super()
    this.labels = labels
    this.field = StateField.define({
      create: (state) => this.buildField(state),
      update: (value, transaction) => {
        if (transaction.docChanged || transaction.effects.some((effect) => effect.is(refreshMarkdownBlockDecorations)) || (this.selectionOverlaps(value.ranges, transaction.startState) !== this.selectionOverlaps(value.ranges, transaction.state))) return this.buildField(transaction.state)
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
    return ranges.some((range) => state.selection.ranges.some((selection) => selection.empty
      ? selection.head >= range.from && selection.head < range.to
      : selection.from < range.to && selection.to > range.from))
  }

  private buildField(state: EditorState): FrontMatterField {
    const blocks = readFrontMatterBlocks(state)
    const ranges = blocks.map(({ from, to }) => ({ from, to }))
    const decorations = blocks.flatMap((block) => this.selectionOverlaps([block], state)
      ? []
      : [Decoration.replace({ widget: new FrontMatterWidget(block.summary, block.from, block.to, this.labels), block: true }).range(block.from, block.to)])
    return { decorations: Decoration.set(decorations, true), ranges }
  }
}
