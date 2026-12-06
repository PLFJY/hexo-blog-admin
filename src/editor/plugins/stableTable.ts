import { forceParsing, syntaxTree } from '@codemirror/language'
import { EditorState, StateField, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { TablePlugin } from 'draftly/plugins'
import { refreshMarkdownBlockDecorations } from './markdownParseRefresh'

type Alignment = 'left' | 'center' | 'right'
type CellRange = { from: number; to: number; raw: string }
type TableRange = {
  from: number
  to: number
  startLine: number
  endLine: number
  delimiterLine: number
  alignments: Alignment[]
  rows: CellRange[][]
}
type TableFieldValue = { decorations: DecorationSet }

const delimiterPattern = /^:?-{3,}:?$/
const breakPattern = /<br\s*\/?\s*>/gi
const pipeReplacement = Decoration.replace({})
const delimiterReplacement = Decoration.replace({})
const cellMark = (header: boolean, alignment: Alignment, last: boolean) =>
  Decoration.mark({ class: `cm-draftly-table-cell${header ? ' cm-draftly-table-th' : ''}${alignment === 'center' ? ' cm-draftly-table-cell-center' : alignment === 'right' ? ' cm-draftly-table-cell-right' : ''}${last ? ' cm-draftly-table-cell-last' : ''}` })

function pipePositions(text: string) {
  const positions: number[] = []
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '`') {
      let tickCount = 1
      while (text[index + tickCount] === '`') tickCount += 1
      let escaped = 0
      for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) escaped += 1
      if (escaped % 2 === 0) {
        let close = index + tickCount
        while (close < text.length) {
          const next = text.indexOf('`', close)
          if (next < 0) break
          let closeCount = 1
          while (text[next + closeCount] === '`') closeCount += 1
          if (closeCount === tickCount) {
            index = next + closeCount - 1
            break
          }
          close = next + closeCount
        }
      }
      continue
    }
    if (text[index] !== '|') continue
    let slashes = 0
    for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) slashes += 1
    if (slashes % 2 === 0) positions.push(index)
  }
  return positions
}

function cellsForLine(from: number, text: string, expectedCount?: number): CellRange[] {
  const pipes = pipePositions(text)
  const leadingPipe = pipes[0] !== undefined && text.slice(0, pipes[0]).trim() === ''
  const trailingPipe = pipes.at(-1) !== undefined && text.slice(pipes.at(-1)! + 1).trim() === ''
  const start = leadingPipe ? pipes[0]! + 1 : 0
  const end = trailingPipe ? pipes.at(-1)! : text.length
  const separators = pipes.filter((pipe) => pipe >= start && pipe < end)
  const cells: CellRange[] = []
  let cursor = start
  for (const pipe of separators) {
    cells.push({ from: from + cursor, to: from + pipe, raw: text.slice(cursor, pipe) })
    cursor = pipe + 1
  }
  cells.push({ from: from + cursor, to: from + end, raw: text.slice(cursor, end) })
  if (expectedCount === undefined) return cells
  if (cells.length > expectedCount) return []
  while (cells.length < expectedCount) {
    const position = from + end
    cells.push({ from: position, to: position, raw: '' })
  }
  return cells
}

function alignmentForCell(text: string): Alignment {
  const left = text.trim().startsWith(':')
  const right = text.trim().endsWith(':')
  return left && right ? 'center' : right ? 'right' : 'left'
}

function visibleBounds(text: string) {
  const leading = text.length - text.trimStart().length
  const trailing = text.length - text.trimEnd().length
  if (text.trim().length === 0) {
    const start = Math.min(Math.floor(text.length / 2), Math.max(text.length - 1, 0))
    return { start, end: Math.min(start + 1, text.length) }
  }
  return { start: leading, end: text.length - trailing }
}

function readTables(state: EditorState): TableRange[] {
  const tables: TableRange[] = []
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== 'Table' || node.to <= node.from) return
      const headerNode = node.node.getChild('TableHeader')
      if (!headerNode) return
      const rowNodes: Array<{ from: number }> = []
      for (let child = node.node.firstChild; child; child = child.nextSibling) {
        if (child.name !== 'TableHeader' && child.name !== 'TableRow') continue
        rowNodes.push({ from: child.from })
      }
      const first = state.doc.lineAt(headerNode.from)
      if (rowNodes.length === 0) return
      const limit = state.doc.lineAt(node.to).number
      const delimiterLine = first.number + 1
      if (delimiterLine > limit) return
      const delimiter = state.doc.line(delimiterLine)
      const delimiterCells = cellsForLine(delimiter.from, delimiter.text)
      const columnCount = delimiterCells.length
      const alignments = delimiterCells.map((cell) => cell.raw.trim())
      if (columnCount === 0 || !alignments.every((value) => delimiterPattern.test(value))) return
      const rows = rowNodes.map(({ from }) => {
        const line = state.doc.lineAt(from)
        return cellsForLine(line.from, line.text, columnCount)
      })
      if (rows.some((row) => row.length === 0)) return
      const endLine = Math.max(...rowNodes.map(({ from }) => state.doc.lineAt(from).number))
      tables.push({
        from: first.from,
        to: state.doc.line(endLine).to,
        startLine: first.number,
        endLine,
        delimiterLine,
        alignments: alignments.map(alignmentForCell),
        rows,
      })
    },
  })
  return tables
}

class TableBreakWidget extends WidgetType {
  override eq() { return true }

  toDOM() {
    const span = document.createElement('span')
    span.className = 'cm-draftly-table-break'
    span.setAttribute('aria-label', 'line break')
    span.appendChild(document.createElement('br'))
    return span
  }

  override ignoreEvent() { return false }
}

class TableControlsWidget extends WidgetType {
  readonly key: string
  readonly onAddRow: () => void
  readonly onAddColumn: () => void

  constructor(key: string, onAddRow: () => void, onAddColumn: () => void) {
    super()
    this.key = key
    this.onAddRow = onAddRow
    this.onAddColumn = onAddColumn
  }

  override eq(other: TableControlsWidget) { return this.key === other.key }

  toDOM() {
    const anchor = document.createElement('span')
    anchor.className = 'cm-draftly-table-controls-anchor'
    for (const [label, className, action] of [
      ['Add column', 'cm-draftly-table-control cm-draftly-table-control-column', this.onAddColumn],
      ['Add row', 'cm-draftly-table-control cm-draftly-table-control-row', this.onAddRow],
    ] as const) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = className
      button.setAttribute('tabindex', '0')
      button.setAttribute('aria-label', label)
      button.textContent = '+'
      button.addEventListener('mousedown', (event) => {
        event.preventDefault()
        event.stopPropagation()
      })
      button.addEventListener('click', (event) => {
        event.stopPropagation()
        action()
      })
      anchor.appendChild(button)
    }
    return anchor
  }

  override ignoreEvent() { return false }
}

function tableDecorations(state: EditorState, tables: TableRange[], plugin: StableTablePlugin) {
  const decorations: Range<Decoration>[] = []
  const lineClasses = {
    header: Decoration.line({ class: 'cm-draftly-table-row cm-draftly-table-header-row' }),
    delimiter: Decoration.line({ class: 'cm-draftly-table-row cm-draftly-table-delimiter-row' }),
    body: Decoration.line({ class: 'cm-draftly-table-row cm-draftly-table-body-row' }),
    even: Decoration.line({ class: 'cm-draftly-table-row cm-draftly-table-body-row cm-draftly-table-row-even' }),
    last: Decoration.line({ class: 'cm-draftly-table-row-last' }),
  }

  for (const table of tables) {
    for (let lineNumber = table.startLine; lineNumber <= table.endLine; lineNumber += 1) {
      const line = state.doc.line(lineNumber)
      if (lineNumber === table.delimiterLine) {
        decorations.push(lineClasses.delimiter.range(line.from))
        if (line.from < line.to) decorations.push(delimiterReplacement.range(line.from, line.to))
        continue
      }
      const rowIndex = lineNumber - table.startLine - (lineNumber > table.delimiterLine ? 1 : 0)
      const header = lineNumber === table.startLine
      const cells = table.rows[header ? 0 : rowIndex] ?? []
      decorations.push(header ? lineClasses.header.range(line.from) : rowIndex % 2 === 0 ? lineClasses.body.range(line.from) : lineClasses.even.range(line.from))
      if (!header && lineNumber === table.endLine) decorations.push(lineClasses.last.range(line.from))
      const pipes = pipePositions(line.text)
      for (const pipe of pipes) decorations.push(pipeReplacement.range(line.from + pipe, line.from + pipe + 1))
      cells.forEach((cell, index) => {
        const visible = visibleBounds(cell.raw)
        if (cell.from < cell.to) decorations.push(cellMark(header, table.alignments[index] ?? 'left', index === cells.length - 1).range(cell.from, cell.to))
        if (visible.start > 0) decorations.push(pipeReplacement.range(cell.from, cell.from + visible.start))
        if (visible.end < cell.raw.length) decorations.push(pipeReplacement.range(cell.from + visible.end, cell.to))
        let match: RegExpExecArray | null
        const matcher = new RegExp(breakPattern)
        while ((match = matcher.exec(cell.raw)) !== null) {
          decorations.push(Decoration.replace({ widget: new TableBreakWidget() }).range(cell.from + match.index, cell.from + match.index + match[0].length))
        }
      })
    }
    decorations.push(Decoration.widget({
      widget: new TableControlsWidget(
        `${table.from}:${table.to}`,
        () => plugin.insertRowAtTable(table.from),
        () => plugin.insertColumnAtTable(table.from),
      ),
      side: 1,
    }).range(table.to))
  }
  return Decoration.set(decorations, true)
}

/** Keeps Draftly's table parser, key handling and block wrappers while providing layout-changing rows directly from a StateField. */
export class StableTablePlugin extends TablePlugin {
  private readonly field = StateField.define<TableFieldValue>({
    create: (state) => this.buildField(state),
    update: (value, transaction) => transaction.docChanged || transaction.reconfigured || transaction.effects.some((effect) => effect.is(refreshMarkdownBlockDecorations))
      ? this.buildField(transaction.state)
      : value,
    provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
  })

  override getExtensions(): Extension[] {
    return [...super.getExtensions(), this.field]
  }

  override buildDecorations() {}
  override onViewUpdate() {}

  override onViewReady(view: EditorView) {
    this.currentView = view
  }

  insertRowAtTable(from: number) {
    const view = this.editableView()
    if (!view) return
    if (!forceParsing(view, view.state.doc.length, 1_000)) return
    view.dispatch({ effects: refreshMarkdownBlockDecorations.of(undefined) })
    const table = readTables(view.state).find((item) => item.from === from)
    if (!table) return
    const columns = Math.max(1, table.alignments.length)
    const row = `|${Array.from({ length: columns }, () => ' ').join('|')}|`
    const lineBreak = view.state.facet(EditorState.lineSeparator) || '\n'
    view.dispatch({ changes: { from: table.to, insert: `${lineBreak}${row}` } })
  }

  insertColumnAtTable(from: number) {
    const view = this.editableView()
    if (!view) return
    if (!forceParsing(view, view.state.doc.length, 1_000)) return
    view.dispatch({ effects: refreshMarkdownBlockDecorations.of(undefined) })
    const table = readTables(view.state).find((item) => item.from === from)
    if (!table) return
    const changes: { from: number; insert: string }[] = []
    for (let lineNumber = table.startLine; lineNumber <= table.endLine; lineNumber += 1) {
      const line = view.state.doc.line(lineNumber)
      const pipes = pipePositions(line.text)
      if (pipes.length === 0) continue
      const hasTrailingPipe = pipes.at(-1) === line.text.length - 1
      const delimiter = lineNumber === table.delimiterLine
      changes.push({
        from: hasTrailingPipe ? line.from + pipes.at(-1)! : line.to,
        insert: hasTrailingPipe ? delimiter ? '| ---' : '| ' : delimiter ? ' | ---' : ' | |',
      })
    }
    if (changes.length > 0) view.dispatch({ changes: changes.sort((left, right) => right.from - left.from) })
  }

  private currentView: EditorView | null = null

  private editableView() {
    const view = this.currentView
    if (!view || view.state.readOnly || !view.state.facet(EditorView.editable) || view.composing) return undefined
    return view
  }

  override onViewDestroy(view: EditorView) {
    if (this.currentView === view) this.currentView = null
  }

  private buildField(state: EditorState): TableFieldValue {
    const tables = readTables(state)
    return { decorations: tableDecorations(state, tables, this) }
  }
}
