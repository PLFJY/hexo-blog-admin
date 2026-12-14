import { isolateHistory, redo, redoDepth, undo, undoDepth } from '@codemirror/commands'
import { acceptCompletion, autocompletion } from '@codemirror/autocomplete'
import { ensureSyntaxTree, foldGutter } from '@codemirror/language'
import { Compartment, EditorSelection, EditorState, Prec, StateEffect, StateField, Transaction } from '@codemirror/state'
import { EditorView, highlightActiveLineGutter, keymap, lineNumbers, type ViewUpdate } from '@codemirror/view'
import CodeMirror from '@uiw/react-codemirror'
import {
  Button,
  ColorArea,
  ColorPicker,
  ColorSlider,
  Field,
  Input,
  mergeClasses,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  Menu,
  MenuButton,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Overflow,
  OverflowItem,
  Toolbar,
  ToolbarButton as FluentToolbarButton,
  ToolbarDivider,
  ToolbarGroup,
  useIsOverflowItemVisible,
  useOverflowMenu,
  makeStyles,
  tokens,
} from '@fluentui/react-components'
import {
  ArrowRedoRegular,
  ArrowUndoRegular,
  CheckboxCheckedRegular,
  ChevronDownRegular,
  CodeBlockRegular,
  CodeRegular,
  DividerShortRegular,
  FlowchartRegular,
  HighlightRegular,
  ImageRegular,
  LinkRegular,
  MathFormulaRegular,
  MoreHorizontalRegular,
  TableRegular,
  TextBoldRegular,
  TextBulletListRegular,
  TextHeader1Regular,
  TextItalicRegular,
  TextNumberListLtrRegular,
  TextQuoteRegular,
  TextStrikethroughRegular,
  TextUnderlineRegular,
} from '@fluentui/react-icons'
import { Fragment, forwardRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useAppTheme } from '../app/themeContext'
import type { DraftlyPlugin } from 'draftly/editor'
import {
  createDraftlyPlugins,
  createFluentEditorTheme,
  createMarkdownModeExtensions,
  type MarkdownEditorLabels,
  type MarkdownEditorMode,
  type MarkdownEditorTheme,
  type MarkdownResourceResolver,
} from '../editor/markdownModes'
import { serializeEditorDocument } from '../editor/document'
import { hasMathSyntax } from '../editor/hasMathSyntax'
import { extractImageFilesFromPasteEvent } from '../lib/clipboardImages'
import { createMarkdownEditRequestId, type MarkdownEditRequest } from '../lib/markdownEditRequest'
import { findMarkdownImageReferences } from '../shared/markdownAssets'
import { readFrontMatterProperties, setFrontMatterProperty, type FrontMatterProperties, type FrontMatterPropertyKey, type FrontMatterPropertyValue } from '../shared/frontMatter'
import { mapStructuredEditAnchor } from '../lib/structuredEditAnchor'
import { getFrontMatterRange } from '../editor/plugins/frontMatter'
import { htmlTagCompletion } from '../editor/htmlCompletion'
import { isSafeMarkdownLinkUrl } from '../lib/markdownSanitizer'
import { MarkdownStructureDialog, type MarkdownStructureKind, type MarkdownStructureValues } from './MarkdownStructureDialog'

export type { MarkdownEditRequest } from '../lib/markdownEditRequest'

function getFrontMatterPropertyValue(properties: FrontMatterProperties, key: FrontMatterPropertyKey): FrontMatterPropertyValue {
  if (key === 'tags' || key === 'categories') return properties[key] ?? []
  if (key === 'published') return properties.published
  return properties[key] ?? ''
}

function sameFrontMatterValue(left: FrontMatterPropertyValue, right: FrontMatterPropertyValue) {
  return Array.isArray(left) || Array.isArray(right)
    ? JSON.stringify(left) === JSON.stringify(right)
    : left === right
}

function smallestTextChange(before: string, after: string) {
  let from = 0
  while (from < before.length && from < after.length && before[from] === after[from]) from += 1
  let beforeEnd = before.length
  let afterEnd = after.length
  while (beforeEnd > from && afterEnd > from && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd -= 1
    afterEnd -= 1
  }
  return { from, to: beforeEnd, insert: after.slice(from, afterEnd) }
}

const useStyles = makeStyles({
  shell: {
    display: 'flex',
    flexDirection: 'column',
    gap: tokens.spacingVerticalXS,
    minWidth: 0,
    minHeight: 0,
    flex: 1,
    height: '100%',
    width: '100%',
    boxSizing: 'border-box',
  },
  toolbar: {
    display: 'flex',
    flexWrap: 'nowrap',
    gap: tokens.spacingHorizontalXS,
    alignItems: 'center',
    minWidth: 0,
    width: '100%',
    maxWidth: '100%',
    boxSizing: 'border-box',
    overflow: 'hidden',
    whiteSpace: 'nowrap',
  },
  editRequestNotice: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: tokens.spacingHorizontalS,
    padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalS}`,
    borderRadius: tokens.borderRadiusSmall,
    color: tokens.colorNeutralForeground2,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  toolbarItem: {
    display: 'inline-flex',
    flexShrink: 0,
  },
  toolbarButton: {
    '@media (max-width: 720px)': { minWidth: '44px', minHeight: '44px' },
  },
  toolbarOverflowMenu: {
    flexShrink: 0,
    '@media (max-width: 720px)': { minWidth: '44px', minHeight: '44px' },
  },
  splitButtonGroup: {
    display: 'inline-flex',
    gap: '1px',
    alignItems: 'center',
  },
  colorPopover: {
    display: 'grid',
    gap: tokens.spacingVerticalS,
    minWidth: '260px',
    padding: tokens.spacingVerticalM,
  },
  colorPicker: {
    display: 'grid',
    gap: tokens.spacingVerticalS,
  },
  colorArea: {
    width: '100%',
    minWidth: '0 !important',
    minHeight: '0 !important',
    aspectRatio: '1',
  },
  colorSlider: {
    width: '100%',
    minWidth: '0 !important',
  },
  colorActions: {
    display: 'flex',
    justifyContent: 'flex-end',
  },
  iconWithIndicator: {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '20px',
    height: '20px',
  },
  textColorGlyph: {
    fontSize: '17px',
    lineHeight: '20px',
    fontWeight: 200,
    color: tokens.colorNeutralForeground1,
  },
  colorIndicator: {
    position: 'absolute',
    right: '1px',
    bottom: '-2px',
    left: '1px',
    height: '3px',
    borderRadius: tokens.borderRadiusCircular,
    boxShadow: `0 0 0 1px ${tokens.colorNeutralStroke1}`,
  },
  root: {
    flex: 1,
    height: '100%',
    minHeight: 0,
    minWidth: 0,
    width: '100%',
    maxWidth: '100%',
    overflow: 'hidden',
    boxSizing: 'border-box',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    '& .cm-editor': {
      height: '100%',
      minHeight: 0,
      fontSize: '14px',
      maxWidth: '100%',
      overflowX: 'hidden',
    },
    '& .cm-scroller': {
      height: '100%',
      minHeight: 0,
      overflow: 'auto',
      maxWidth: '100%',
      fontFamily: 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", Menlo, monospace',
    },
    '& .cm-content': {
      padding: `${tokens.spacingVerticalM} 0`,
      paddingBottom: '30vh',
    },
  },
})

const toolbarOverflowReserve = 130

type MarkdownEditorProps = {
  value: string
  onChange: (value: string) => void
  mode?: MarkdownEditorMode
  readOnly?: boolean
  resolveResourceUrl?: MarkdownResourceResolver
  onPreviewSyncPositionChange?: (position: PreviewSyncPosition) => void
  onCursorPositionChange?: (position: { line: number; column: number }) => void
  onEditorViewChange?: (view: EditorView | null) => void
  onCompositionStateChange?: (composing: boolean) => void
  onContentEdit?: (line?: number) => void
  onSaveShortcut?: () => void
  editRequest?: MarkdownEditRequest
  onEditConsumed?: (id: string) => void
  onEditRejected?: (request: MarkdownEditRequest, currentMarkdown: string) => void
  onPasteImages?: (files: File[], anchorId: string, finishAnchor: (requestIds: string[]) => void) => void
  onOpenAssets?: () => void
  documentKey?: string
  compact?: boolean
  toolbarPortalTarget?: Element | null
}

type FormatAction = 'bold' | 'italic' | 'link' | 'underline' | 'highlight' | 'inlineCode' | 'codeBlock' | 'quote' | 'strikethrough' | 'color' | 'heading' | 'unorderedList' | 'orderedList' | 'taskList' | 'horizontalRule' | 'table' | 'math' | 'mermaid'

type EditorCommandHandlers = {
  readOnly: boolean
  save?: () => void
  format: (view: EditorView, action: FormatAction) => void
  insertBreak: (view: EditorView) => void
}

type ToolbarCommand = {
  id: string
  group: 'history' | 'text' | 'structure' | 'insert'
  label: string
  shortcut?: string
  icon: ReactElement
  priority: number
  disabled: boolean
  pressed?: boolean
  execute: () => void
}


const editorCommandHandlers = new WeakMap<EditorView, EditorCommandHandlers>()
const runFormatCommand = (action: FormatAction) => (view: EditorView) => {
  const handlers = editorCommandHandlers.get(view)
  if (handlers?.readOnly) return true
  handlers?.format(view, action)
  return true
}

function toggleLinePrefix(view: EditorView, prefix: string, matcher: RegExp, toggleExisting = true, selection = view.state.selection) {
  const state = view.state
  const main = selection.main
  const endPosition = main.to > main.from && state.doc.lineAt(main.to).from === main.to ? main.to - 1 : main.to
  const firstLine = state.doc.lineAt(main.from)
  const lastLine = state.doc.lineAt(endPosition)
  const originalLines = Array.from({ length: lastLine.number - firstLine.number + 1 }, (_, index) => state.doc.line(firstLine.number + index))
  const prefixes = originalLines.map((line) => line.text.match(matcher)?.[0] ?? '')
  const removePrefixes = toggleExisting && prefixes.every(Boolean)
  const nextPrefixes = prefixes.map(() => removePrefixes ? '' : prefix)
  const nextLines = originalLines.map((line, index) => `${nextPrefixes[index]}${line.text.slice(prefixes[index]!.length)}`)
  const inserted = nextLines.join('\n')
  const totalDelta = inserted.length - (lastLine.to - firstLine.from)

  const mapPosition = (position: number) => {
    if (position < firstLine.from) return position
    if (position > lastLine.to) return position + totalDelta
    const lineIndex = Math.min(originalLines.length - 1, Math.max(0, state.doc.lineAt(position).number - firstLine.number))
    const oldLine = originalLines[lineIndex]!
    const newLineStart = oldLine.from + nextPrefixes.slice(0, lineIndex).reduce((sum, value, index) => sum + value.length - prefixes[index]!.length, 0)
    const contentOffset = Math.max(0, position - oldLine.from - prefixes[lineIndex]!.length)
    return newLineStart + nextPrefixes[lineIndex]!.length + contentOffset
  }
  const mappedSelection = EditorSelection.create(
    selection.ranges.map((range) => EditorSelection.range(mapPosition(range.anchor), mapPosition(range.head))),
    selection.mainIndex,
  )
  view.dispatch({ changes: { from: firstLine.from, to: lastLine.to, insert: inserted }, selection: mappedSelection, scrollIntoView: true })
  view.focus()
}

function insertBlock(view: EditorView, kind: 'horizontalRule' | 'table' | 'math' | 'mermaid') {
  const selection = view.state.selection.main
  const selected = view.state.doc.sliceString(selection.from, selection.to)
  let insert: string
  let innerOffset: number
  if (kind === 'horizontalRule') {
    insert = `${selection.from === view.state.doc.lineAt(selection.from).from ? '' : '\n'}---\n`
    innerOffset = insert.length
  } else if (kind === 'table') {
    insert = `| Column 1 | Column 2 |\n| --- | --- |\n| ${selected} |  |`
    innerOffset = 2
  } else {
    const marker = kind === 'math' ? '$$' : '```mermaid'
    const close = kind === 'math' ? '$$' : '```'
    const body = selected || (kind === 'mermaid' ? 'flowchart TD\n  A[Start] --> B[Finish]' : '')
    insert = `${marker}\n${body}\n${close}`
    innerOffset = marker.length + 1
  }
  view.dispatch({
    changes: { from: selection.from, to: selection.to, insert },
    selection: selected ? { anchor: selection.from + innerOffset, head: selection.from + innerOffset + selected.length } : { anchor: selection.from + innerOffset },
    scrollIntoView: true,
  })
  view.focus()
}

function findMarkdownLink(state: EditorState) {
  const selection = state.selection.main
  const line = state.doc.lineAt(selection.head)
  const pattern = /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
  for (const match of line.text.matchAll(pattern)) {
    const start = line.from + (match.index ?? 0)
    const end = start + match[0].length
    if (selection.head < start || selection.head > end) continue
    const labelOffset = match[0].indexOf('](')
    return { from: start, to: end, text: match[1] ?? '', url: match[2] ?? '', labelFrom: start + 1, labelTo: start + labelOffset }
  }
  return undefined
}

function markdownLinkText(text: string) {
  return text.replace(/\\/g, '\\\\').replace(/\]/g, '\\]').replace(/[\r\n]+/g, ' ')
}

function markdownLinkUrl(url: string) {
  return url.trim().replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')
}

function hasMarkdownWrapper(view: EditorView, before: string, after = before) {
  const { from, to, empty } = view.state.selection.main
  if (empty) return view.state.doc.sliceString(from - before.length, from) === before && view.state.doc.sliceString(to, to + after.length) === after
  const selected = view.state.doc.sliceString(from, to)
  return selected.startsWith(before) && selected.endsWith(after)
}
const editorKeymap = Prec.highest(keymap.of([
  { key: 'Tab', run: acceptCompletion },
  { key: 'Mod-s', run: (view) => { const handlers = editorCommandHandlers.get(view); if (!handlers?.readOnly) handlers?.save?.(); return true } },
  { key: 'Mod-z', run: (view) => editorCommandHandlers.get(view)?.readOnly === true },
  { key: 'Mod-y', run: (view) => editorCommandHandlers.get(view)?.readOnly === true },
  { key: 'Mod-Shift-z', run: (view) => editorCommandHandlers.get(view)?.readOnly === true },
  { key: 'Mod-b', run: runFormatCommand('bold') },
  { key: 'Mod-i', run: runFormatCommand('italic') },
  { key: 'Mod-u', run: runFormatCommand('underline') },
  { key: 'Mod-h', run: runFormatCommand('highlight') },
  { key: 'Mod-`', run: runFormatCommand('inlineCode') },
  { key: 'Mod-e', run: runFormatCommand('quote') },
  { key: 'Mod-d', run: runFormatCommand('strikethrough') },
  { key: 'Shift-Enter', run: (view) => { const handlers = editorCommandHandlers.get(view); if (handlers?.readOnly) return true; handlers?.insertBreak(view); return true } },
]))

export type PreviewSyncPosition = {
  line: number
  source: 'scroll' | 'cursor'
  fallbackRatio?: number
  immediate?: boolean
}

type MarkdownEditorSession = {
  modeCompartment: Compartment
  themeCompartment: Compartment
  readOnlyCompartment: Compartment
  viewportCompartment: Compartment
  plugins: ReturnType<typeof createDraftlyPlugins>
  loadedOptionalPlugins: Set<string>
  loadingOptionalPlugins: Set<string>
  failedOptionalPlugins: Set<string>
  lineSeparator: string
  mode: MarkdownEditorMode
  theme: MarkdownEditorTheme
  readOnly: boolean
  compact: boolean
}

function createMutableResourceResolver(initialResolver?: MarkdownResourceResolver) {
  let currentResolver = initialResolver ?? ((src: string) => src)
  return {
    resolve: (src: string) => currentResolver(src),
    update: (resolver?: MarkdownResourceResolver) => {
      currentResolver = resolver ?? ((src: string) => src)
    },
  }
}

const readOnlyExtensions = (readOnly: boolean) => [
  EditorState.readOnly.of(readOnly),
  EditorView.editable.of(!readOnly),
]
const editorViewportExtensions = (compact: boolean) => compact ? [] : [lineNumbers(), highlightActiveLineGutter(), foldGutter()]

type EditInsertionAnchor = { from: number; to: number; conflicted?: boolean }
type AnchorRequestLifecycle = {
  expectedRequestIds: Set<string> | null
  consumedRequestIds: Set<string>
  release: () => void
}
const setEditInsertionAnchor = StateEffect.define<{ id: string; anchor: EditInsertionAnchor }>()
const releaseEditInsertionAnchor = StateEffect.define<string>()
const editInsertionAnchorField = StateField.define<Map<string, EditInsertionAnchor>>({
  create: () => new Map(),
  update(value, transaction) {
    let anchors = value
    if (transaction.docChanged && value.size > 0) {
      anchors = new Map([...value].map(([id, anchor]) => [id, mapStructuredEditAnchor(anchor, transaction.changes)]))
    }
    for (const effect of transaction.effects) {
      if (effect.is(setEditInsertionAnchor)) {
        if (anchors === value) anchors = new Map(value)
        anchors.set(effect.value.id, effect.value.anchor)
      } else if (effect.is(releaseEditInsertionAnchor) && anchors.has(effect.value)) {
        if (anchors === value) anchors = new Map(value)
        anchors.delete(effect.value)
      }
    }
    return anchors
  },
})

const createMarkdownEditorSession = (
  value: string,
  mode: MarkdownEditorMode,
  theme: MarkdownEditorTheme,
  resolveResourceUrl: MarkdownResourceResolver,
  readOnly: boolean,
  compact: boolean,
  labels: MarkdownEditorLabels,
): MarkdownEditorSession => ({
  modeCompartment: new Compartment(),
  themeCompartment: new Compartment(),
  readOnlyCompartment: new Compartment(),
  viewportCompartment: new Compartment(),
  plugins: createDraftlyPlugins(resolveResourceUrl, [], labels),
  loadedOptionalPlugins: new Set(),
  loadingOptionalPlugins: new Set(),
  failedOptionalPlugins: new Set(),
  lineSeparator: value.includes('\r\n') ? '\r\n' : '\n',
  mode,
  theme,
  readOnly,
  compact,
})

const clampRatio = (ratio: number) => Math.max(0, Math.min(1, ratio))
const defaultTextColor = '#ff0000'

const isApplePlatform = () =>
  typeof navigator !== 'undefined' && (/Mac|iPhone|iPad|iPod/.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent))

const formatShortcut = (key: string) => `${isApplePlatform() ? '⌘' : 'Ctrl'} + ${key}`
const buildTooltip = (label: string, shortcut?: string) => (shortcut ? `${label} · ${shortcut}` : label)
const createEditorInstanceKey = (documentKey: string | undefined, revision: number) => `${documentKey ?? '__hba_single_document__'}:${revision}`

const isPointerSelectionUpdate = (update: ViewUpdate) =>
  update.transactions.some((transaction) => {
    const userEvent = transaction.annotation(Transaction.userEvent)
    return userEvent === 'select.pointer' || userEvent?.startsWith('select.pointer')
  })

function normalizeHexColor(value: string | undefined) {
  const trimmed = value?.trim() ?? ''
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase()
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    return `#${trimmed.slice(1).split('').map((char) => `${char}${char}`).join('')}`.toLowerCase()
  }
  return null
}

type HsvColor = {
  h: number
  s: number
  v: number
  a?: number
}

function hexToHsv(hex: string): HsvColor {
  const normalized = normalizeHexColor(hex) ?? defaultTextColor
  const red = Number.parseInt(normalized.slice(1, 3), 16) / 255
  const green = Number.parseInt(normalized.slice(3, 5), 16) / 255
  const blue = Number.parseInt(normalized.slice(5, 7), 16) / 255
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const delta = max - min
  let hue = 0

  if (delta !== 0) {
    if (max === red) hue = 60 * (((green - blue) / delta) % 6)
    else if (max === green) hue = 60 * ((blue - red) / delta + 2)
    else hue = 60 * ((red - green) / delta + 4)
  }

  return {
    h: hue < 0 ? hue + 360 : hue,
    s: max === 0 ? 0 : delta / max,
    v: max,
    a: 1,
  }
}

function hsvToHex(color: HsvColor) {
  const hue = ((color.h % 360) + 360) % 360
  const saturation = clampRatio(color.s)
  const value = clampRatio(color.v)
  const chroma = value * saturation
  const x = chroma * (1 - Math.abs((hue / 60) % 2 - 1))
  const match = value - chroma
  const [red, green, blue] =
    hue < 60 ? [chroma, x, 0]
      : hue < 120 ? [x, chroma, 0]
        : hue < 180 ? [0, chroma, x]
          : hue < 240 ? [0, x, chroma]
            : hue < 300 ? [x, 0, chroma]
              : [chroma, 0, x]
  return `#${[red, green, blue]
    .map((channel) => Math.round((channel + match) * 255).toString(16).padStart(2, '0'))
    .join('')}`
}

const getPreviewPosition = (view: EditorView, source: PreviewSyncPosition['source']): PreviewSyncPosition => {
  const scrollDom = view.scrollDOM
  const maxScrollTop = scrollDom.scrollHeight - scrollDom.clientHeight
  const fallbackRatio = maxScrollTop > 0 ? clampRatio(scrollDom.scrollTop / maxScrollTop) : 0
  return {
    line: view.state.doc.lineAt(view.state.selection.main.head).number,
    source,
    fallbackRatio,
    immediate: source === 'cursor',
  }
}

export function MarkdownEditor({
  value,
  onChange,
  mode = 'source',
  readOnly = false,
  resolveResourceUrl,
  onPreviewSyncPositionChange,
  onCursorPositionChange,
  onEditorViewChange,
  onCompositionStateChange,
  onContentEdit,
  onSaveShortcut,
  editRequest,
  onEditConsumed,
  onEditRejected,
  onPasteImages,
  onOpenAssets,
  documentKey,
  compact = false,
  toolbarPortalTarget,
}: MarkdownEditorProps) {
  const styles = useStyles()
  const { t } = useTranslation()
  const editorLabels = useMemo<MarkdownEditorLabels>(() => ({
    openLink: t('editor.openLink'),
    linkToTemplate: t('editor.linkToTemplate'),
    image: t('editor.image'),
    imageNotFoundTemplate: t('editor.imageNotFoundTemplate'),
    publicAsset: t('editor.publicAsset'),
    frontMatter: t('editor.frontMatter'),
    date: t('editor.frontMatterDate'),
    updated: t('editor.frontMatterUpdated'),
    tags: t('editor.frontMatterTags'),
    categories: t('editor.frontMatterCategories'),
    published: t('editor.frontMatterPublished'),
    unpublished: t('editor.frontMatterUnpublished'),
  }), [t])
  const { resolvedMode } = useAppTheme()
  const editorTheme: MarkdownEditorTheme = resolvedMode
  const editorModeRef = useRef<MarkdownEditorMode>(mode)
  const editorThemeRef = useRef<MarkdownEditorTheme>(editorTheme)
  const editorCompactRef = useRef(compact)
  const readOnlyRef = useRef(readOnly)
  const [sessionResourceResolver] = useState(() => createMutableResourceResolver(resolveResourceUrl))

  useLayoutEffect(() => {
    editorModeRef.current = mode
    editorThemeRef.current = editorTheme
    editorCompactRef.current = compact
    readOnlyRef.current = readOnly
    sessionResourceResolver.update(resolveResourceUrl)
  }, [compact, editorTheme, mode, readOnly, resolveResourceUrl, sessionResourceResolver])

  const createSession = useCallback(
    (seedValue: string, initialMode: MarkdownEditorMode, initialTheme: MarkdownEditorTheme, initialReadOnly: boolean, initialCompact: boolean) =>
      createMarkdownEditorSession(
        seedValue,
        initialMode,
        initialTheme,
        sessionResourceResolver.resolve,
        initialReadOnly,
        initialCompact,
        editorLabels,
      ),
    [editorLabels, sessionResourceResolver],
  )
  const [editorView, setEditorView] = useState<EditorView | null>(null)
  const [editorSeedValue, setEditorSeedValue] = useState(value)
  const [editorRevision, setEditorRevision] = useState(0)
  const [editorSession, setEditorSession] = useState(() => createSession(value, mode, editorTheme, readOnly, compact))
  const [lastTextColor, setLastTextColor] = useState(defaultTextColor)
  const [draftTextColor, setDraftTextColor] = useState(defaultTextColor)
  const [colorPopoverOpen, setColorPopoverOpen] = useState(false)
  const [toolbarState, setToolbarState] = useState({
    canUndo: false,
    canRedo: false,
    bold: false,
    italic: false,
    underline: false,
    strikethrough: false,
    highlight: false,
  })
  const [compositionRevision, setCompositionRevision] = useState(0)
  const [structuredDialog, setStructuredDialog] = useState<{ kind: MarkdownStructureKind; text: string; url: string; validationMessage?: string } | null>(null)

  const editorLiveValueRef = useRef(value)
  const editorDocumentKeyRef = useRef(documentKey)
  const editorViewRef = useRef<EditorView | null>(null)
  const structuredEditRef = useRef<{
    kind: MarkdownStructureKind
    view: EditorView
    documentKey: string | undefined
    from: number
    to: number
    selectedText: string
    conflicted?: boolean
  } | null>(null)
  const composingRef = useRef(false)
  const compositionSessionRef = useRef<{ view: EditorView; documentKey: string | undefined } | null>(null)
  const lastPropValueRef = useRef(value)
  const pendingReconfigureRef = useRef(new Set<() => void>())
  const compositionFrameRef = useRef<number | undefined>(undefined)
  const compositionUnlockFrameRef = useRef<number | undefined>(undefined)
  const onChangeRef = useRef(onChange)
  const onPreviewSyncPositionChangeRef = useRef(onPreviewSyncPositionChange)
  const onCursorPositionChangeRef = useRef(onCursorPositionChange)
  const onEditorViewChangeRef = useRef(onEditorViewChange)
  const onCompositionStateChangeRef = useRef(onCompositionStateChange)
  const onContentEditRef = useRef(onContentEdit)
  const onEditConsumedRef = useRef(onEditConsumed)
  const onEditRejectedRef = useRef(onEditRejected)
  const anchorRequestLifecyclesRef = useRef(new Map<string, AnchorRequestLifecycle>())
  const [editRequestNotice, setEditRequestNotice] = useState<string | null>(null)
  const activeEditorSessionRef = useRef<MarkdownEditorSession | null>(null)
  const configuredEditorSessionRef = useRef<MarkdownEditorSession | null>(null)
  const configuredModeRef = useRef(mode)
  const configuredThemeRef = useRef<MarkdownEditorTheme>(editorTheme)
  const configuredResolverRef = useRef(resolveResourceUrl)
  const configuredReadOnlyRef = useRef(readOnly)
  const lastAppliedEditRequestIdRef = useRef<string | undefined>(undefined)

  const acknowledgeAnchoredRequest = useCallback((request: MarkdownEditRequest) => {
    if (request.kind !== 'insert' || !request.anchorId) return
    const lifecycle = anchorRequestLifecyclesRef.current.get(request.anchorId)
    if (!lifecycle) return
    lifecycle.consumedRequestIds.add(request.id)
    if (lifecycle.expectedRequestIds && [...lifecycle.expectedRequestIds].every((id) => lifecycle.consumedRequestIds.has(id))) {
      lifecycle.release()
    }
  }, [])

  useEffect(() => () => {
    for (const lifecycle of anchorRequestLifecyclesRef.current.values()) lifecycle.release()
    anchorRequestLifecyclesRef.current.clear()
  }, [documentKey, editorView])

  const serializeDocument = useCallback((view: EditorView) => {
    return serializeEditorDocument(view.state.doc, editorSession.lineSeparator)
  }, [editorSession])

  const editorInstanceKey = useMemo(() => createEditorInstanceKey(documentKey, editorRevision), [documentKey, editorRevision])

  const updateToolbarState = useCallback((view: EditorView) => {
    const next = {
      canUndo: undoDepth(view.state) > 0,
      canRedo: redoDepth(view.state) > 0,
      bold: hasMarkdownWrapper(view, '**'),
      italic: hasMarkdownWrapper(view, '*'),
      underline: hasMarkdownWrapper(view, '<u>', '</u>'),
      strikethrough: hasMarkdownWrapper(view, '~~'),
      highlight: hasMarkdownWrapper(view, '=='),
    }
    setToolbarState((current) => Object.keys(next).every((key) => current[key as keyof typeof current] === next[key as keyof typeof next]) ? current : next)
  }, [])

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    onPreviewSyncPositionChangeRef.current = onPreviewSyncPositionChange
  }, [onPreviewSyncPositionChange])

  useEffect(() => {
    onCursorPositionChangeRef.current = onCursorPositionChange
  }, [onCursorPositionChange])

  useEffect(() => {
    onEditorViewChangeRef.current = onEditorViewChange
  }, [onEditorViewChange])

  useLayoutEffect(() => {
    onCompositionStateChangeRef.current = onCompositionStateChange
  }, [onCompositionStateChange])

  useEffect(() => {
    onContentEditRef.current = onContentEdit
  }, [onContentEdit])

  useEffect(() => {
    onEditConsumedRef.current = onEditConsumed
  }, [onEditConsumed])

  useEffect(() => {
    onEditRejectedRef.current = onEditRejected
  }, [onEditRejected])

  const resetEditorDocument = useCallback((nextValue: string, nextDocumentKey = editorDocumentKeyRef.current) => {
    if (composingRef.current) onCompositionStateChangeRef.current?.(false)
    window.cancelAnimationFrame(compositionFrameRef.current ?? 0)
    window.cancelAnimationFrame(compositionUnlockFrameRef.current ?? 0)
    compositionFrameRef.current = undefined
    compositionUnlockFrameRef.current = undefined
    compositionSessionRef.current = null
    composingRef.current = false
    pendingReconfigureRef.current.clear()
    editorDocumentKeyRef.current = nextDocumentKey
    lastPropValueRef.current = nextValue
    editorLiveValueRef.current = nextValue
    setEditorSeedValue(nextValue)
    setEditorSession(createSession(nextValue, editorModeRef.current, editorThemeRef.current, readOnlyRef.current, editorCompactRef.current))
    setEditorRevision((revision) => revision + 1)
  }, [createSession])

  const markLocalValue = useCallback((nextValue: string) => {
    editorLiveValueRef.current = nextValue
  }, [])

  useEffect(() => {
    if (editorDocumentKeyRef.current !== documentKey) {
      resetEditorDocument(value, documentKey)
      return
    }

    if (value === lastPropValueRef.current) return
    lastPropValueRef.current = value
    if (value === editorLiveValueRef.current || editRequest?.documentKey === documentKey) return

    // Same-document whole-document updates must carry an identity, expected
    // Markdown version and source through MarkdownEditRequest. A value prop by
    // itself is only a controlled echo and must never replace a newer editor.
    setEditRequestNotice(t('editor.externalUpdateRequiresRequest'))
  }, [documentKey, editRequest, resetEditorDocument, t, value])

  useEffect(() => {
    return () => {
      window.cancelAnimationFrame(compositionFrameRef.current ?? 0)
      window.cancelAnimationFrame(compositionUnlockFrameRef.current ?? 0)
      editorViewRef.current = null
      onEditorViewChangeRef.current?.(null)
    }
  }, [])

  const emitPreviewSyncPosition = useCallback((view: EditorView, source: PreviewSyncPosition['source']) => {
    onPreviewSyncPositionChangeRef.current?.(getPreviewPosition(view, source))
  }, [])

  const emitCursorPosition = useCallback((view: EditorView) => {
    const position = view.state.selection.main.head
    const line = view.state.doc.lineAt(position)
    onCursorPositionChangeRef.current?.({ line: line.number, column: position - line.from + 1 })
  }, [])

  const emitChange = useCallback((nextValue: string, view?: EditorView) => {
    const serializedValue = view ? serializeDocument(view) : nextValue
    markLocalValue(serializedValue)
    if (view) onContentEditRef.current?.(view.state.doc.lineAt(view.state.selection.main.head).number)
    onChangeRef.current(serializedValue)
  }, [markLocalValue, serializeDocument])

  const dispatchCurrentValue = useCallback((view: EditorView) => {
    emitChange(view.state.doc.toString(), view)
    view.focus()
  }, [emitChange])

  const openStructuredDialog = useCallback((kind: MarkdownStructureKind) => {
    const view = editorViewRef.current
    if (!view || readOnlyRef.current || composingRef.current) return
    const selection = view.state.selection.main
    const selectedText = view.state.sliceDoc(selection.from, selection.to)
    const existingLink = kind === 'link' ? findMarkdownLink(view.state) : undefined
    const from = existingLink?.from ?? selection.from
    const to = existingLink?.to ?? selection.to
    const text = existingLink?.text ?? selectedText
    const url = existingLink?.url ?? ''
    structuredEditRef.current = {
      kind,
      view,
      documentKey: editorDocumentKeyRef.current,
      from,
      to,
      selectedText: view.state.sliceDoc(from, to),
    }
    setStructuredDialog({ kind, text, url })
  }, [])

  const closeStructuredDialog = useCallback(() => {
    structuredEditRef.current = null
    setStructuredDialog(null)
  }, [])

  const applyStructuredEdit = useCallback(<K extends MarkdownStructureKind>(kind: K, values: MarkdownStructureValues[K]) => {
    const pending = structuredEditRef.current
    const view = editorViewRef.current
    if (!pending || pending.kind !== kind || !view || pending.view !== view || pending.documentKey !== editorDocumentKeyRef.current) {
      setStructuredDialog((current) => current ? { ...current, validationMessage: t('editor.structuredEditStale') } : current)
      return
    }
    if (pending.conflicted || view.state.doc.sliceString(pending.from, pending.to) !== pending.selectedText) {
      setStructuredDialog((current) => current ? { ...current, validationMessage: t('editor.structuredEditStale') } : current)
      return
    }
    const { from, to, selectedText } = pending

    if (kind === 'heading') {
      const level = (values as MarkdownStructureValues['heading']).level
      toggleLinePrefix(view, level ? `${'#'.repeat(level)} ` : '', /^#{1,6}\s+/, false, EditorSelection.single(from, to))
    } else if (kind === 'link') {
      const { text, url } = values as MarkdownStructureValues['link']
      if (!isSafeMarkdownLinkUrl(url)) {
        closeStructuredDialog()
        return
      }
      const markdown = `[${markdownLinkText(text)}](${markdownLinkUrl(url)})`
      const labelFrom = from + 1
      view.dispatch({
        changes: { from, to, insert: markdown },
        selection: { anchor: labelFrom, head: labelFrom + markdownLinkText(text).length },
        scrollIntoView: true,
      })
    } else if (kind === 'table') {
      const { rows, columns } = values as MarkdownStructureValues['table']
      const header = `| ${Array.from({ length: columns }, (_, index) => `Column ${index + 1}`).join(' | ')} |`
      const divider = `| ${Array.from({ length: columns }, () => '---').join(' | ')} |`
      const bodyRows = Array.from({ length: rows }, (_, row) => `| ${Array.from({ length: columns }, (_, column) => row === 0 && column === 0 ? selectedText : '').join(' | ')} |`)
      const table = [header, divider, ...bodyRows].join('\n')
      const line = view.state.doc.lineAt(from)
      const endLine = view.state.doc.lineAt(to)
      const linePrefix = view.state.sliceDoc(line.from, from)
      const suffix = view.state.sliceDoc(to, endLine.to)
      const prefixBreak = linePrefix.trim() ? '\n\n' : ''
      const suffixBreak = suffix.trim() ? '\n\n' : '\n'
      const insert = `${prefixBreak}${table}${suffixBreak}`
      const cellFrom = from + prefixBreak.length + header.length + divider.length + 2 + 2
      const cellText = selectedText
      view.dispatch({
        changes: { from, to, insert },
        selection: cellText
          ? { anchor: cellFrom, head: cellFrom + cellText.length }
          : { anchor: cellFrom },
        scrollIntoView: true,
      })
    } else {
      const { language } = values as MarkdownStructureValues['codeBlock']
      const fence = `\`\`\`${language === 'text' ? '' : language}`
      const line = view.state.doc.lineAt(from)
      const endLine = view.state.doc.lineAt(to)
      const prefixBreak = view.state.sliceDoc(line.from, from).trim() ? '\n\n' : ''
      const suffixBreak = view.state.sliceDoc(to, endLine.to).trim() ? '\n\n' : '\n'
      const insert = `${prefixBreak}${fence}\n${selectedText}\n\`\`\`${suffixBreak}`
      const bodyFrom = from + prefixBreak.length + fence.length + 1
      view.dispatch({
        changes: { from, to, insert },
        selection: selectedText
          ? { anchor: bodyFrom, head: bodyFrom + selectedText.length }
          : { anchor: bodyFrom },
        scrollIntoView: true,
      })
    }
    dispatchCurrentValue(view)
    closeStructuredDialog()
  }, [closeStructuredDialog, dispatchCurrentValue, t])

  const wrapSelection = useCallback((view: EditorView, before: string, after: string, fallback = 'text') => {
    const selection = view.state.selection.main
    const selected = view.state.doc.sliceString(selection.from, selection.to)
    if (selected.startsWith(before) && selected.endsWith(after) && selected.length >= before.length + after.length) {
      const insert = selected.slice(before.length, selected.length - after.length)
      view.dispatch({
        changes: { from: selection.from, to: selection.to, insert },
        selection: { anchor: selection.from, head: selection.from + insert.length },
        scrollIntoView: true,
      })
      dispatchCurrentValue(view)
      return
    }
    if (selected) {
      const beforeFrom = selection.from - before.length
      const afterTo = selection.to + after.length
      const hasWrappedContext =
        beforeFrom >= 0 &&
        afterTo <= view.state.doc.length &&
        view.state.doc.sliceString(beforeFrom, selection.from) === before &&
        view.state.doc.sliceString(selection.to, afterTo) === after
      if (hasWrappedContext) {
        view.dispatch({
          changes: [
            { from: selection.to, to: afterTo, insert: '' },
            { from: beforeFrom, to: selection.from, insert: '' },
          ],
          selection: { anchor: beforeFrom, head: beforeFrom + selected.length },
          scrollIntoView: true,
        })
        dispatchCurrentValue(view)
        return
      }
    }
    const text = selected || fallback
    const insert = `${before}${text}${after}`
    const fallbackFrom = selection.from + before.length
    const fallbackTo = fallbackFrom + fallback.length
    view.dispatch({
      changes: { from: selection.from, to: selection.to, insert },
      selection: selected ? { anchor: selection.from, head: selection.from + insert.length } : { anchor: fallbackFrom, head: fallbackTo },
      scrollIntoView: true,
    })
    dispatchCurrentValue(view)
  }, [dispatchCurrentValue])

  const wrapColorSelection = useCallback((view: EditorView, color: string) => {
    const selection = view.state.selection.main
    const selected = view.state.doc.sliceString(selection.from, selection.to)
    const exactColorSpan = selected.match(/^<span style="color: #[0-9a-f]{6}">([\s\S]*)<\/span>$/i)
    if (exactColorSpan) {
      const insert = exactColorSpan[1]
      view.dispatch({
        changes: { from: selection.from, to: selection.to, insert },
        selection: { anchor: selection.from, head: selection.from + insert.length },
        scrollIntoView: true,
      })
      dispatchCurrentValue(view)
      return
    }
    wrapSelection(view, `<span style="color: ${color}">`, '</span>')
  }, [dispatchCurrentValue, wrapSelection])

  const insertCodeBlock = useCallback((view: EditorView) => {
    const selection = view.state.selection.main
    const selected = view.state.doc.sliceString(selection.from, selection.to)
    const insert = selected ? `\`\`\`\n${selected}\n\`\`\`` : `\`\`\`\n\n\`\`\``
    view.dispatch({
      changes: { from: selection.from, to: selection.to, insert },
      selection: { anchor: selection.from + 3 },
      scrollIntoView: true,
    })
    dispatchCurrentValue(view)
  }, [dispatchCurrentValue])

  const insertQuote = useCallback((view: EditorView) => {
    const selection = view.state.selection.main
    if (selection.empty) {
      view.dispatch({
        changes: { from: selection.from, to: selection.to, insert: '> ' },
        selection: { anchor: selection.from + 2 },
        scrollIntoView: true,
      })
      dispatchCurrentValue(view)
      return
    }
    const doc = view.state.doc
    const endPosition = selection.to > selection.from && doc.lineAt(selection.to).from === selection.to ? selection.to - 1 : selection.to
    const startLine = doc.lineAt(selection.from)
    const endLine = doc.lineAt(endPosition)
    const lines = []
    for (let lineNumber = startLine.number; lineNumber <= endLine.number; lineNumber += 1) {
      const line = doc.line(lineNumber)
      lines.push(line.text ? `> ${line.text}` : '>')
    }
    const insert = lines.join('\n')
    view.dispatch({
      changes: { from: startLine.from, to: endLine.to, insert },
      selection: { anchor: startLine.from, head: startLine.from + insert.length },
      scrollIntoView: true,
    })
    dispatchCurrentValue(view)
  }, [dispatchCurrentValue])

  const insertBreak = useCallback((view: EditorView) => {
    if (readOnlyRef.current || composingRef.current) return
    const selection = view.state.selection.main
    view.dispatch({
      changes: { from: selection.from, to: selection.to, insert: '<br>\n' },
      selection: { anchor: selection.from + 5 },
      scrollIntoView: true,
    })
    dispatchCurrentValue(view)
  }, [dispatchCurrentValue])

  const replaceSelectionInView = useCallback((view: EditorView, action: FormatAction, color = lastTextColor) => {
    if (readOnlyRef.current || composingRef.current) return
    if (action === 'bold') wrapSelection(view, '**', '**')
    else if (action === 'italic') wrapSelection(view, '*', '*')
    else if (action === 'link') wrapSelection(view, '[', '](url)')
    else if (action === 'underline') wrapSelection(view, '<u>', '</u>')
    else if (action === 'highlight') wrapSelection(view, '==', '==')
    else if (action === 'inlineCode') wrapSelection(view, '`', '`')
    else if (action === 'strikethrough') wrapSelection(view, '~~', '~~')
    else if (action === 'color') wrapColorSelection(view, color)
    else if (action === 'codeBlock') insertCodeBlock(view)
    else if (action === 'quote') insertQuote(view)
    else if (action === 'heading') toggleLinePrefix(view, '# ', /^#{1,6}\s+/)
    else if (action === 'unorderedList') toggleLinePrefix(view, '- ', /^[-+*]\s+/)
    else if (action === 'orderedList') toggleLinePrefix(view, '1. ', /^\d+[.)]\s+/)
    else if (action === 'taskList') toggleLinePrefix(view, '- [ ] ', /^[-+*]\s+\[[ xX]\]\s+/)
    else if (action === 'horizontalRule' || action === 'table' || action === 'math' || action === 'mermaid') insertBlock(view, action)
  }, [insertCodeBlock, insertQuote, lastTextColor, wrapColorSelection, wrapSelection])

  const replaceSelection = useCallback((action: FormatAction, color?: string) => {
    if (!editorView || readOnlyRef.current || composingRef.current) return
    replaceSelectionInView(editorView, action, color)
  }, [editorView, replaceSelectionInView])

  const applyTextColor = useCallback((color: string) => {
    const normalized = normalizeHexColor(color)
    if (!normalized) return
    setLastTextColor(normalized)
    setDraftTextColor(normalized)
    replaceSelection('color', normalized)
  }, [replaceSelection])

  const mobileSafeEditorTheme = useMemo(
    () =>
      EditorView.theme({
        '&': { maxWidth: '100%' },
        '.cm-scroller': { overflowX: 'hidden' },
        '.cm-content': { minWidth: '0', maxWidth: '100%' },
        '.cm-line': { overflowWrap: 'anywhere', wordBreak: 'break-word' },
        '.cm-gutters': { flexShrink: '0', fontVariantNumeric: 'tabular-nums' },
        '.cm-lineNumbers .cm-gutterElement': {
          minWidth: '3.25em',
          boxSizing: 'border-box',
          textAlign: 'right',
          fontVariantNumeric: 'tabular-nums',
        },
      }),
    [],
  )

  useLayoutEffect(() => {
    if (!editorView) return undefined
    editorCommandHandlers.set(editorView, { readOnly, save: onSaveShortcut, format: replaceSelectionInView, insertBreak })
    return () => {
      editorCommandHandlers.delete(editorView)
    }
  }, [editorView, insertBreak, onSaveShortcut, readOnly, replaceSelectionInView])

  const editorExtensions = useMemo(
    () => [
      EditorState.lineSeparator.of(editorSession.lineSeparator),
      editInsertionAnchorField,
      mobileSafeEditorTheme,
      EditorView.scrollMargins.of((view) => ({
        bottom: Math.round(view.scrollDOM.clientHeight * 0.3),
      })),
      editorKeymap,
      autocompletion({ override: [htmlTagCompletion] }),
      editorSession.viewportCompartment.of(editorViewportExtensions(editorSession.compact)),
      editorSession.modeCompartment.of(
        createMarkdownModeExtensions(editorSession.mode, editorSession.theme, editorSession.plugins),
      ),
      editorSession.themeCompartment.of(createFluentEditorTheme(editorSession.theme)),
      editorSession.readOnlyCompartment.of(readOnlyExtensions(editorSession.readOnly)),
    ],
    [editorSession, mobileSafeEditorTheme],
  )

  const basicSetup = useMemo(
    () => ({
      foldGutter: false,
      highlightActiveLine: false,
      highlightActiveLineGutter: false,
      lineNumbers: false,
      history: true,
      defaultKeymap: true,
      historyKeymap: true,
      // Leave find-in-page to the browser: CodeMirror's own search panel and
      // its Mod-f keymap are disabled.
      searchKeymap: false,
    }),
    [],
  )

  useLayoutEffect(() => {
    if (!editorView || activeEditorSessionRef.current !== editorSession) return

    const nextMode = mode
    const nextTheme: MarkdownEditorTheme = resolvedMode
    const nextReadOnly = readOnly
    if (configuredEditorSessionRef.current !== editorSession) {
      configuredEditorSessionRef.current = editorSession
      configuredModeRef.current = editorSession.mode
      configuredThemeRef.current = editorSession.theme
      configuredResolverRef.current = resolveResourceUrl
      configuredReadOnlyRef.current = editorSession.readOnly
    }
    const resolverChanged = configuredResolverRef.current !== resolveResourceUrl
    if (
      configuredModeRef.current === nextMode &&
      configuredThemeRef.current === nextTheme &&
      configuredReadOnlyRef.current === nextReadOnly &&
      !resolverChanged && editorSession.compact === compact
    ) return

    let cancelled = false
    const pendingReconfigurations = pendingReconfigureRef.current
    const applyReconfiguration = () => {
      if (cancelled || editorViewRef.current !== editorView || activeEditorSessionRef.current !== editorSession) return
      editorView.dispatch({
        effects: [
          editorSession.modeCompartment.reconfigure(
            createMarkdownModeExtensions(nextMode, nextTheme, editorSession.plugins),
          ),
          editorSession.themeCompartment.reconfigure(createFluentEditorTheme(nextTheme)),
          editorSession.readOnlyCompartment.reconfigure(readOnlyExtensions(nextReadOnly)),
          editorSession.viewportCompartment.reconfigure(editorViewportExtensions(compact)),
        ],
        annotations: Transaction.addToHistory.of(false),
      })
      configuredModeRef.current = nextMode
      configuredThemeRef.current = nextTheme
      configuredResolverRef.current = resolveResourceUrl
      configuredReadOnlyRef.current = nextReadOnly
      editorSession.compact = compact
      pendingReconfigurations.delete(applyReconfiguration)
    }
    if (composingRef.current) pendingReconfigurations.add(applyReconfiguration)
    else applyReconfiguration()
    return () => {
      cancelled = true
      pendingReconfigurations.delete(applyReconfiguration)
    }
  }, [compact, editorSession, editorView, mode, readOnly, resolveResourceUrl, resolvedMode])

  useEffect(() => {
    if (!editorView || mode !== 'live' || readOnly) return
    const source = editorView.state.doc.toString()
    const needsMath = hasMathSyntax(source)
    const needsMermaid = /^\s*(?:>\s*)*(?:(?:[-+*]|\d+[.)])\s+)?(?:`{3,}|~{3,})\s*mermaid(?:\s|$)/im.test(source)
    const requests: { name: string; load: Promise<DraftlyPlugin> }[] = []
    if (needsMath && !editorSession.loadedOptionalPlugins.has('math') && !editorSession.loadingOptionalPlugins.has('math') && !editorSession.failedOptionalPlugins.has('math')) {
      editorSession.loadingOptionalPlugins.add('math')
      requests.push({ name: 'math', load: import('../editor/plugins/safeMath').then(({ SafeMathPlugin }) => new SafeMathPlugin()) })
    }
    if (needsMermaid && !editorSession.loadedOptionalPlugins.has('mermaid') && !editorSession.loadingOptionalPlugins.has('mermaid') && !editorSession.failedOptionalPlugins.has('mermaid')) {
      editorSession.loadingOptionalPlugins.add('mermaid')
      requests.push({ name: 'mermaid', load: import('../editor/plugins/hexoMermaid').then(({ HexoMermaidPlugin }) => new HexoMermaidPlugin({
        renderingLabel: t('editor.mermaidRendering'),
        syntaxErrorLabel: t('editor.mermaidSyntaxError'),
        renderErrorLabel: t('editor.mermaidRenderError'),
        diagramLabel: t('editor.mermaidDiagram'),
      })) })
    }
    if (requests.length === 0) return

    void Promise.all(requests.map(async (request) => {
      try {
        return { name: request.name, plugin: await request.load }
      } catch (error) {
        editorSession.failedOptionalPlugins.add(request.name)
        console.error(`Unable to load Draftly ${request.name} rendering`, error)
        return { name: request.name, plugin: undefined }
      }
    })).then((loaded) => {
      const applyLoadedPlugins = () => {
        if (editorViewRef.current !== editorView || activeEditorSessionRef.current !== editorSession || editorModeRef.current !== 'live') {
          for (const request of requests) editorSession.loadingOptionalPlugins.delete(request.name)
          pendingReconfigureRef.current.delete(applyLoadedPlugins)
          return
        }
        let changed = false
        for (const item of loaded) {
          if (!item.plugin || editorSession.loadedOptionalPlugins.has(item.name)) continue
          editorSession.plugins.push(item.plugin)
          editorSession.loadedOptionalPlugins.add(item.name)
          changed = true
        }
        for (const request of requests) editorSession.loadingOptionalPlugins.delete(request.name)
        if (changed) {
          editorView.dispatch({
            effects: editorSession.modeCompartment.reconfigure(
              createMarkdownModeExtensions(editorModeRef.current, editorThemeRef.current, editorSession.plugins),
            ),
            annotations: Transaction.addToHistory.of(false),
          })
        }
        pendingReconfigureRef.current.delete(applyLoadedPlugins)
      }
      if (composingRef.current) pendingReconfigureRef.current.add(applyLoadedPlugins)
      else applyLoadedPlugins()
    }).catch((error: unknown) => {
      for (const request of requests) editorSession.loadingOptionalPlugins.delete(request.name)
      console.error('Unable to configure optional Draftly rendering', error)
    })
  }, [editorSession, editorView, mode, readOnly, t, value])

  useEffect(() => {
    if (!editorView || mode === 'preview') return undefined
    const frame = window.requestAnimationFrame(() => editorView.requestMeasure())
    return () => window.cancelAnimationFrame(frame)
  }, [editorView, mode, resolvedMode])

  const runNativeHistory = useCallback((command: 'undo' | 'redo') => {
    if (!editorView || readOnlyRef.current || composingRef.current) return
    editorView.focus()
    if (command === 'undo') undo(editorView)
    else redo(editorView)
    updateToolbarState(editorView)
  }, [editorView, updateToolbarState])

  const toolbarCommands = useMemo<ToolbarCommand[]>(() => [
    { id: 'undo', group: 'history', label: t('editor.undo'), icon: <ArrowUndoRegular />, priority: 120, disabled: readOnly || !toolbarState.canUndo, execute: () => runNativeHistory('undo') },
    { id: 'redo', group: 'history', label: t('editor.redo'), icon: <ArrowRedoRegular />, priority: 0, disabled: readOnly || !toolbarState.canRedo, execute: () => runNativeHistory('redo') },
    { id: 'bold', group: 'text', label: t('editor.bold'), shortcut: formatShortcut('B'), icon: <TextBoldRegular />, priority: 110, disabled: readOnly, pressed: toolbarState.bold, execute: () => replaceSelection('bold') },
    { id: 'italic', group: 'text', label: t('editor.italic'), shortcut: formatShortcut('I'), icon: <TextItalicRegular />, priority: 95, disabled: readOnly, pressed: toolbarState.italic, execute: () => replaceSelection('italic') },
    { id: 'underline', group: 'text', label: t('editor.underline'), shortcut: formatShortcut('U'), icon: <TextUnderlineRegular />, priority: 60, disabled: readOnly, pressed: toolbarState.underline, execute: () => replaceSelection('underline') },
    { id: 'strikethrough', group: 'text', label: t('editor.strikethrough'), shortcut: formatShortcut('D'), icon: <TextStrikethroughRegular />, priority: 55, disabled: readOnly, pressed: toolbarState.strikethrough, execute: () => replaceSelection('strikethrough') },
    { id: 'inline-code', group: 'text', label: t('editor.inlineCode'), shortcut: formatShortcut('`'), icon: <CodeRegular />, priority: 70, disabled: readOnly, execute: () => replaceSelection('inlineCode') },
    { id: 'link', group: 'text', label: t('editor.link'), icon: <LinkRegular />, priority: 95, disabled: readOnly, execute: () => openStructuredDialog('link') },
    { id: 'highlight', group: 'text', label: t('editor.highlight'), shortcut: formatShortcut('H'), icon: <HighlightRegular />, priority: 45, disabled: readOnly, pressed: toolbarState.highlight, execute: () => replaceSelection('highlight') },
    { id: 'heading', group: 'structure', label: t('editor.heading'), icon: <TextHeader1Regular />, priority: 115, disabled: readOnly, execute: () => openStructuredDialog('heading') },
    { id: 'unordered-list', group: 'structure', label: t('editor.unorderedList'), icon: <TextBulletListRegular />, priority: 100, disabled: readOnly, execute: () => replaceSelection('unorderedList') },
    { id: 'ordered-list', group: 'structure', label: t('editor.orderedList'), icon: <TextNumberListLtrRegular />, priority: 58, disabled: readOnly, execute: () => replaceSelection('orderedList') },
    { id: 'task-list', group: 'structure', label: t('editor.taskList'), icon: <CheckboxCheckedRegular />, priority: 40, disabled: readOnly, execute: () => replaceSelection('taskList') },
    { id: 'quote', group: 'structure', label: t('editor.quote'), shortcut: formatShortcut('E'), icon: <TextQuoteRegular />, priority: 50, disabled: readOnly, execute: () => replaceSelection('quote') },
    { id: 'horizontal-rule', group: 'structure', label: t('editor.horizontalRule'), icon: <DividerShortRegular />, priority: 25, disabled: readOnly, execute: () => replaceSelection('horizontalRule') },
    { id: 'table', group: 'structure', label: t('editor.table'), icon: <TableRegular />, priority: 35, disabled: readOnly, execute: () => openStructuredDialog('table') },
    { id: 'code-block', group: 'structure', label: t('editor.codeBlock'), icon: <CodeBlockRegular />, priority: 65, disabled: readOnly, execute: () => openStructuredDialog('codeBlock') },
    { id: 'image', group: 'insert', label: t('editor.images'), icon: <ImageRegular />, priority: 90, disabled: readOnly || !onOpenAssets, execute: () => onOpenAssets?.() },
    { id: 'math', group: 'insert', label: t('editor.insertMath'), icon: <MathFormulaRegular />, priority: 20, disabled: readOnly, execute: () => replaceSelection('math') },
    { id: 'mermaid', group: 'insert', label: t('editor.insertMermaid'), icon: <FlowchartRegular />, priority: 15, disabled: readOnly, execute: () => replaceSelection('mermaid') },
  ], [onOpenAssets, openStructuredDialog, readOnly, replaceSelection, runNativeHistory, t, toolbarState])
  useEffect(() => {
    if (!editorView || !editRequest || readOnly || composingRef.current) return undefined
    if (lastAppliedEditRequestIdRef.current === editRequest.id) return undefined
    if (editRequest.documentKey !== documentKey) {
      lastAppliedEditRequestIdRef.current = editRequest.id
      if (editRequest.kind === 'replace-front-matter-properties') {
        if (onEditRejectedRef.current) onEditRejectedRef.current(editRequest, serializeDocument(editorView))
        else onEditConsumedRef.current?.(editRequest.id)
      } else onEditConsumedRef.current?.(editRequest.id)
      acknowledgeAnchoredRequest(editRequest)
      return undefined
    }

    // Mark the request before dispatching. The dispatch synchronously notifies the
    // controlled parent and can cause this effect to run again before the parent
    // has cleared editRequest.
    lastAppliedEditRequestIdRef.current = editRequest.id

    if (editRequest.kind === 'replace-document') {
      const currentMarkdown = serializeDocument(editorView)
      if (currentMarkdown !== editRequest.expectedMarkdown) {
        onEditRejectedRef.current?.(editRequest, currentMarkdown)
        if (!onEditRejectedRef.current) {
          onEditConsumedRef.current?.(editRequest.id)
          setEditRequestNotice(t('editor.externalUpdateConflict'))
        }
        return undefined
      }
    }

    if (editRequest.kind === 'insert') {
      const anchor = editRequest.anchorId
        ? editorView.state.field(editInsertionAnchorField).get(editRequest.anchorId)
        : undefined
      const backgroundInsertion = Boolean(editRequest.anchorId)
      const currentSelection = editorView.state.selection.main
      const from = anchor ? anchor.conflicted ? anchor.to : anchor.from : backgroundInsertion ? currentSelection.head : currentSelection.from
      const to = anchor ? anchor.to : backgroundInsertion ? currentSelection.head : currentSelection.to
      const nextAnchorPosition = from + editRequest.text.length
      editorView.dispatch({
        changes: { from, to, insert: editRequest.text },
        ...(backgroundInsertion ? {} : { selection: { anchor: nextAnchorPosition }, scrollIntoView: true }),
        effects: anchor
          ? [setEditInsertionAnchor.of({ id: editRequest.anchorId!, anchor: { from: nextAnchorPosition, to: nextAnchorPosition } })]
          : [],
      })
      if (!backgroundInsertion) editorView.focus()
      else if (!anchor) queueMicrotask(() => {
        if (editorViewRef.current === editorView && editorDocumentKeyRef.current === documentKey) setEditRequestNotice(t('editor.imageInsertionFallback'))
      })
      emitChange(editorView.state.doc.toString(), editorView)
      if (anchor?.conflicted) queueMicrotask(() => {
        if (editorViewRef.current === editorView && editorDocumentKeyRef.current === documentKey) setEditRequestNotice(t('editor.imageInsertionFallback'))
      })
    } else if (editRequest.kind === 'replace-document') {
      const currentState = editorView.state
      const current = currentState.doc.toString()
      if (current !== editRequest.markdown) {
        const selection = EditorSelection.create(
          currentState.selection.ranges.map((range) => EditorSelection.range(
            Math.min(range.anchor, editRequest.markdown.length),
            Math.min(range.head, editRequest.markdown.length),
          )),
          currentState.selection.mainIndex,
        )
        editorView.dispatch({
          changes: { from: 0, to: currentState.doc.length, insert: editRequest.markdown },
          selection,
          annotations: [Transaction.userEvent.of('input'), isolateHistory.of('full')],
        })
        emitChange(editorView.state.doc.toString(), editorView)
      }
    } else if (editRequest.kind === 'replace-image-path') {
      const markdown = editorView.state.doc.toString()
      const changes = findMarkdownImageReferences(markdown)
        .filter((reference) => reference.path === editRequest.oldPath)
        .map((reference) => ({ from: reference.pathFrom, to: reference.pathTo, insert: editRequest.newPath }))
      if (changes.length > 0) {
        editorView.dispatch({ changes, annotations: Transaction.userEvent.of('input') })
        emitChange(editorView.state.doc.toString(), editorView)
      }
    } else if (editRequest.kind === 'replace-front-matter-properties') {
      const before = editorView.state.doc.toString()
      let candidate = before
      let rejected = false
      for (const edit of editRequest.edits) {
        const properties = readFrontMatterProperties(candidate)
        const currentValue = getFrontMatterPropertyValue(properties, edit.key)
        if (!sameFrontMatterValue(currentValue, edit.expectedValue)
          || (edit.expectedPublishedInvalid !== undefined && properties.publishedInvalid !== edit.expectedPublishedInvalid)) {
          rejected = true
          break
        }
        const updated = setFrontMatterProperty(candidate, edit.key, edit.value)
        if (updated === undefined) {
          rejected = true
          break
        }
        candidate = updated
      }
      if (rejected) {
        if (onEditRejectedRef.current) onEditRejectedRef.current(editRequest, before)
        else {
          onEditConsumedRef.current?.(editRequest.id)
          setEditRequestNotice(t('editor.structuredEditStale'))
        }
        return undefined
      }
      if (candidate !== before) {
        const change = smallestTextChange(before, candidate)
        editorView.dispatch({ changes: change, annotations: [Transaction.userEvent.of('input'), isolateHistory.of('full')] })
        emitChange(editorView.state.doc.toString(), editorView)
      }
    } else {
      let changed = false
      for (const replacement of editRequest.replacements) {
        if (!replacement.oldText || replacement.oldText === replacement.newText) continue
        const markdown = editorView.state.doc.toString()
        const changes = []
        let from = markdown.indexOf(replacement.oldText)
        while (from >= 0) {
          changes.push({ from, to: from + replacement.oldText.length, insert: replacement.newText })
          from = markdown.indexOf(replacement.oldText, from + replacement.oldText.length)
        }
        if (changes.length > 0) {
          editorView.dispatch({ changes })
          changed = true
        }
      }
      if (changed) {
        editorView.focus()
        emitChange(editorView.state.doc.toString(), editorView)
      }
    }

    onEditConsumedRef.current?.(editRequest.id)
    acknowledgeAnchoredRequest(editRequest)
    return undefined
  }, [acknowledgeAnchoredRequest, compositionRevision, documentKey, editorView, editRequest, emitChange, readOnly, serializeDocument, t])

  useLayoutEffect(() => {
    if (!editorView) return undefined
    let disposed = false
    const pendingReconfigurations = pendingReconfigureRef.current
    const isCurrentComposition = () => !disposed
      && compositionSessionRef.current?.view === editorView
      && compositionSessionRef.current.documentKey === documentKey
      && editorViewRef.current === editorView
      && editorDocumentKeyRef.current === documentKey
    const handleCompositionStart = () => {
      composingRef.current = true
      compositionSessionRef.current = { view: editorView, documentKey }
      onCompositionStateChangeRef.current?.(true)
      window.cancelAnimationFrame(compositionFrameRef.current ?? 0)
      window.cancelAnimationFrame(compositionUnlockFrameRef.current ?? 0)
      compositionFrameRef.current = undefined
      compositionUnlockFrameRef.current = undefined
    }
    const handleCompositionEnd = () => {
      window.cancelAnimationFrame(compositionFrameRef.current ?? 0)
      compositionFrameRef.current = window.requestAnimationFrame(() => {
        compositionFrameRef.current = undefined
        if (!isCurrentComposition()) return
        const nextValue = serializeDocument(editorView)
        markLocalValue(nextValue)
        onContentEditRef.current?.(editorView.state.doc.lineAt(editorView.state.selection.main.head).number)
        onChangeRef.current(nextValue)
        compositionUnlockFrameRef.current = window.requestAnimationFrame(() => {
          compositionUnlockFrameRef.current = undefined
          if (!isCurrentComposition()) return
          composingRef.current = false
          compositionSessionRef.current = null
          onCompositionStateChangeRef.current?.(false)
          setCompositionRevision((revision) => revision + 1)
          const queuedReconfigurations = [...pendingReconfigurations]
          pendingReconfigurations.clear()
          for (const reconfigure of queuedReconfigurations) reconfigure()
        })
      })
    }
    editorView.dom.addEventListener('compositionstart', handleCompositionStart)
    editorView.dom.addEventListener('compositionend', handleCompositionEnd)
    return () => {
      disposed = true
      editorView.dom.removeEventListener('compositionstart', handleCompositionStart)
      editorView.dom.removeEventListener('compositionend', handleCompositionEnd)
      window.cancelAnimationFrame(compositionFrameRef.current ?? 0)
      window.cancelAnimationFrame(compositionUnlockFrameRef.current ?? 0)
      compositionFrameRef.current = undefined
      compositionUnlockFrameRef.current = undefined
      if (compositionSessionRef.current?.view === editorView) {
        compositionSessionRef.current = null
        composingRef.current = false
        onCompositionStateChangeRef.current?.(false)
        pendingReconfigurations.clear()
      }
    }
  }, [documentKey, editorView, markLocalValue, serializeDocument])

  useEffect(() => {
    if (!editorView || !onPasteImages) return undefined
    const handlePaste = (event: ClipboardEvent) => {
      if (readOnlyRef.current) return
      const files = extractImageFilesFromPasteEvent(event)
      if (files.length === 0) return
      event.preventDefault()
      const anchorId = createMarkdownEditRequestId()
      const selection = editorView.state.selection.main
      const documentKeyAtPaste = documentKey
      editorView.dispatch({ effects: setEditInsertionAnchor.of({ id: anchorId, anchor: { from: selection.from, to: selection.to } }) })
      const lifecycle: AnchorRequestLifecycle = {
        expectedRequestIds: null,
        consumedRequestIds: new Set(),
        release: () => undefined,
      }
      lifecycle.release = () => {
        if (anchorRequestLifecyclesRef.current.get(anchorId) !== lifecycle) return
        if (editorViewRef.current !== editorView || editorDocumentKeyRef.current !== documentKeyAtPaste) {
          anchorRequestLifecyclesRef.current.delete(anchorId)
          return
        }
        if (editorView.state.field(editInsertionAnchorField).has(anchorId)) {
          editorView.dispatch({ effects: releaseEditInsertionAnchor.of(anchorId) })
        }
        anchorRequestLifecyclesRef.current.delete(anchorId)
      }
      anchorRequestLifecyclesRef.current.set(anchorId, lifecycle)
      const finishAnchor = (requestIds: string[]) => {
        lifecycle.expectedRequestIds = new Set(requestIds)
        if ([...lifecycle.expectedRequestIds].every((id) => lifecycle.consumedRequestIds.has(id))) lifecycle.release()
      }
      try {
        onPasteImages(files, anchorId, finishAnchor)
      } catch (error) {
        finishAnchor([])
        throw error
      }
    }
    editorView.dom.addEventListener('paste', handlePaste)
    return () => editorView.dom.removeEventListener('paste', handlePaste)
  }, [documentKey, editorView, onPasteImages])

  const handleUpdate = (update: ViewUpdate) => {
    const pendingStructuredEdit = structuredEditRef.current
    if (update.docChanged && pendingStructuredEdit?.view === update.view && pendingStructuredEdit.documentKey === documentKey && !pendingStructuredEdit.conflicted) {
      Object.assign(pendingStructuredEdit, mapStructuredEditAnchor(pendingStructuredEdit, update.changes))
    }
    if (update.docChanged || update.selectionSet) updateToolbarState(update.view)
    if (update.selectionSet) emitCursorPosition(update.view)
    if (!onPreviewSyncPositionChangeRef.current) return
    if (update.docChanged || !update.selectionSet) return

    // 鼠标 / 触摸点击 editor 只是移动光标，不应该强行滚动 preview。
    // 否则会覆盖用户刚刚通过正常滚动建立好的 editor -> preview 对齐。
    if (isPointerSelectionUpdate(update)) return

    emitPreviewSyncPosition(update.view, 'cursor')
  }

  const handleChange = (_nextValue: string, update: ViewUpdate) => {
    const serializedValue = serializeDocument(update.view)
    markLocalValue(serializedValue)
    emitCursorPosition(update.view)
    if (!composingRef.current) {
      onContentEditRef.current?.(update.state.doc.lineAt(update.state.selection.main.head).number)
      onChangeRef.current(serializedValue)
    }
  }

  const normalizedDraftTextColor = normalizeHexColor(draftTextColor)
  const colorError = draftTextColor.trim() && !normalizedDraftTextColor ? t('editor.invalidHexColor') : undefined
  const pickerColor = hexToHsv(normalizedDraftTextColor ?? lastTextColor)

  const formattingToolbar = (
      <Overflow minimumVisible={1} padding={toolbarOverflowReserve} overflowDirection="end">
      <Toolbar className={styles.toolbar} size="small" aria-label={t('editor.toolbarLabel')}>
        <ToolbarCommandGroups commands={toolbarCommands} labels={{
          history: t('editor.toolbar.historyGroup'),
          text: t('editor.toolbar.textGroup'),
          structure: t('editor.toolbar.structureGroup'),
          insert: t('editor.toolbar.insertGroup'),
        }} />
        <OverflowItem id="text-color" priority={5}>
        <div className={mergeClasses(styles.splitButtonGroup, styles.toolbarItem)}>
          <ToolbarButton label={t('editor.textColor')} disabled={readOnly} icon={<span className={styles.textColorGlyph}>A</span>} indicatorColor={lastTextColor} onClick={() => applyTextColor(lastTextColor)} />
          <Popover
            open={colorPopoverOpen}
            onOpenChange={(_, data) => {
              setColorPopoverOpen(data.open)
              if (data.open) setDraftTextColor(lastTextColor)
            }}
            positioning="below-start"
          >
            <PopoverTrigger disableButtonEnhancement>
              <span>
                <ToolbarButton label={t('editor.pickTextColor')} disabled={readOnly} icon={<ChevronDownRegular />} onClick={() => undefined} />
              </span>
            </PopoverTrigger>
            <PopoverSurface className={styles.colorPopover}>
              <ColorPicker color={pickerColor} onColorChange={(_, data) => setDraftTextColor(hsvToHex(data.color))}>
                <div className={styles.colorPicker}>
                  <ColorArea className={styles.colorArea} />
                  <ColorSlider className={styles.colorSlider} />
                </div>
              </ColorPicker>
              <Field label={t('editor.hexColor')} validationState={colorError ? 'error' : 'none'} validationMessage={colorError}>
                <Input value={draftTextColor} onChange={(_, data) => setDraftTextColor(data.value)} />
              </Field>
              <div className={styles.colorActions}>
                <Button
                  appearance="primary"
                  disabled={!normalizedDraftTextColor}
                  onClick={() => {
                    if (!normalizedDraftTextColor) return
                    applyTextColor(normalizedDraftTextColor)
                    setColorPopoverOpen(false)
                  }}
                >
                  {t('editor.applyColor')}
                </Button>
              </div>
            </PopoverSurface>
          </Popover>
        </div>
        </OverflowItem>
        <ToolbarOverflowMenu
          label={t('editor.moreFormatting')}
          items={toolbarCommands}
        />
      </Toolbar>
      </Overflow>
  )

  return (
      <>
      <div className={styles.shell}>
      {!toolbarPortalTarget ? formattingToolbar : null}
      {editRequestNotice ? (
        <div className={styles.editRequestNotice} role="status">
          <span>{editRequestNotice}</span>
          <Button appearance="subtle" size="small" onClick={() => setEditRequestNotice(null)}>{t('actions.close')}</Button>
        </div>
      ) : null}
      <CodeMirror
        key={editorInstanceKey}
        className={styles.root}
        value={editorSeedValue}
        height="100%"
        theme="none"
        extensions={editorExtensions}
        onChange={handleChange}
        onCreateEditor={(view) => {
          if (mode === 'live' && view.state.selection.ranges.length === 1 && view.state.selection.main.empty && view.state.selection.main.head === 0) {
            const document = view.state.doc
            ensureSyntaxTree(view.state, Math.min(document.length, document.line(1).to), 50)
            const frontMatter = getFrontMatterRange(view.state)
            if (frontMatter) view.dispatch({ selection: { anchor: frontMatter.to } })
          }
          activeEditorSessionRef.current = editorSession
          editorViewRef.current = view
          setEditorView(view)
          updateToolbarState(view)
          emitCursorPosition(view)
          onEditorViewChangeRef.current?.(view)
        }}
        onUpdate={handleUpdate}
        basicSetup={basicSetup}
      />
      <MarkdownStructureDialog
        key={structuredDialog?.kind ?? 'closed'}
        open={structuredDialog !== null}
        kind={structuredDialog?.kind ?? null}
        initialText={structuredDialog?.text ?? ''}
        initialUrl={structuredDialog?.url ?? ''}
        onClose={closeStructuredDialog}
        validationMessage={structuredDialog?.validationMessage}
        onConfirm={applyStructuredEdit}
      />
    </div>
    {toolbarPortalTarget ? createPortal(formattingToolbar, toolbarPortalTarget) : null}
    </>
  )
}

const ToolbarButton = forwardRef<HTMLButtonElement, {
  label: string
  shortcut?: string
  icon: ReactElement
  indicatorColor?: string
  disabled?: boolean
  pressed?: boolean
  onClick: () => void
}>(function ToolbarButton({
  label,
  shortcut,
  icon,
  indicatorColor,
  disabled,
  pressed,
  onClick,
}, ref) {
  const styles = useStyles()
  const tooltip = buildTooltip(label, shortcut)
  const buttonIcon = indicatorColor ? (
    <span className={styles.iconWithIndicator}>
      {icon}
      <span className={styles.colorIndicator} style={{ backgroundColor: indicatorColor }} />
    </span>
  ) : icon
  return (
    <FluentToolbarButton ref={ref} className={styles.toolbarButton} appearance="subtle" icon={buttonIcon} onClick={onClick} disabled={disabled} aria-pressed={pressed} aria-label={tooltip} title={tooltip} />
  )
})

function ToolbarCommandItems({ commands }: { commands: ToolbarCommand[] }) {
  return commands.map((command) => (
    <OverflowItem key={command.id} id={command.id} priority={command.priority}>
      <ToolbarButton label={command.label} shortcut={command.shortcut} pressed={command.pressed} disabled={command.disabled} icon={command.icon} onClick={command.execute} />
    </OverflowItem>
  ))
}

function ToolbarCommandGroups({ commands, labels }: {
  commands: ToolbarCommand[]
  labels: Record<ToolbarCommand['group'], string>
}) {
  return (['history', 'text', 'structure', 'insert'] as const).map((group, index) => (
    <Fragment key={group}>
      {index > 0 ? <ToolbarDivider /> : null}
      <ToolbarGroup aria-label={labels[group]}>
        <ToolbarCommandItems commands={commands.filter((command) => command.group === group)} />
      </ToolbarGroup>
    </Fragment>
  ))
}

function ToolbarOverflowMenu({ label, items }: { label: string; items: ToolbarCommand[] }) {
  const styles = useStyles()
  const { ref, isOverflowing } = useOverflowMenu<HTMLButtonElement>('editor-toolbar-overflow')
  return (
    <Menu positioning="below-end">
      <MenuTrigger disableButtonEnhancement>
        <MenuButton
          ref={ref}
          className={styles.toolbarOverflowMenu}
          appearance="subtle"
          size="small"
          aria-label={label}
          title={label}
          tabIndex={isOverflowing ? 0 : -1}
          style={{ visibility: isOverflowing ? 'visible' : 'hidden' }}
          icon={<MoreHorizontalRegular />}
        />
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {items.map((item) => <ToolbarOverflowMenuItem key={item.id} {...item} />)}
        </MenuList>
      </MenuPopover>
    </Menu>
  )
}

function ToolbarOverflowMenuItem({ id, label, shortcut, icon, disabled, pressed, execute }: ToolbarCommand) {
  const isVisible = useIsOverflowItemVisible(id)
  return isVisible ? null : (
    <MenuItem
      icon={icon}
      disabled={disabled}
      role={pressed === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={pressed}
      onClick={execute}
    >
      {shortcut ? `${label} (${shortcut})` : label}
    </MenuItem>
  )
}
