import { redo, redoDepth, undo, undoDepth } from '@codemirror/commands'
import { Compartment, EditorSelection, EditorState, Prec, Transaction } from '@codemirror/state'
import { EditorView, keymap, type ViewUpdate } from '@codemirror/view'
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
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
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
import type { MarkdownTextReplacement } from '../shared/markdownAssets'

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
  toolbarItem: {
    display: 'inline-flex',
    flexShrink: 0,
  },
  toolbarOverflowMenu: {
    flexShrink: 0,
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
  onContentEdit?: (line?: number) => void
  onSaveShortcut?: () => void
  editRequest?: MarkdownEditRequest
  onEditConsumed?: (id: number) => void
  onPasteImages?: (files: File[]) => void
  onOpenAssets?: () => void
  documentKey?: string
}

export type MarkdownEditRequest =
  | { id: number; kind: 'insert'; text: string }
  | { id: number; kind: 'replace-document'; markdown: string }
  | { id: number; kind: 'replace-all'; replacements: MarkdownTextReplacement[] }

type FormatAction = 'bold' | 'italic' | 'link' | 'underline' | 'highlight' | 'inlineCode' | 'codeBlock' | 'quote' | 'strikethrough' | 'color' | 'heading' | 'unorderedList' | 'orderedList' | 'taskList' | 'horizontalRule' | 'table' | 'math' | 'mermaid'

type EditorCommandHandlers = {
  readOnly: boolean
  save?: () => void
  format: (view: EditorView, action: FormatAction) => void
  insertBreak: (view: EditorView) => void
}

const editorCommandHandlers = new WeakMap<EditorView, EditorCommandHandlers>()
const runFormatCommand = (action: FormatAction) => (view: EditorView) => {
  const handlers = editorCommandHandlers.get(view)
  if (handlers?.readOnly) return true
  handlers?.format(view, action)
  return true
}

function toggleLinePrefix(view: EditorView, prefix: string, matcher: RegExp) {
  const state = view.state
  const selection = state.selection
  const main = selection.main
  const endPosition = main.to > main.from && state.doc.lineAt(main.to).from === main.to ? main.to - 1 : main.to
  const firstLine = state.doc.lineAt(main.from)
  const lastLine = state.doc.lineAt(endPosition)
  const originalLines = Array.from({ length: lastLine.number - firstLine.number + 1 }, (_, index) => state.doc.line(firstLine.number + index))
  const prefixes = originalLines.map((line) => line.text.match(matcher)?.[0] ?? '')
  const removePrefixes = prefixes.every(Boolean)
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

function hasMarkdownWrapper(view: EditorView, before: string, after = before) {
  const { from, to, empty } = view.state.selection.main
  if (empty) return view.state.doc.sliceString(from - before.length, from) === before && view.state.doc.sliceString(to, to + after.length) === after
  const selected = view.state.doc.sliceString(from, to)
  return selected.startsWith(before) && selected.endsWith(after)
}
const editorKeymap = Prec.highest(keymap.of([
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
  plugins: ReturnType<typeof createDraftlyPlugins>
  loadedOptionalPlugins: Set<string>
  loadingOptionalPlugins: Set<string>
  failedOptionalPlugins: Set<string>
  lineSeparator: string
  mode: MarkdownEditorMode
  theme: MarkdownEditorTheme
  readOnly: boolean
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
  EditorState.transactionFilter.of((transaction) => readOnly && transaction.docChanged ? [] : transaction),
]

const createMarkdownEditorSession = (
  value: string,
  mode: MarkdownEditorMode,
  theme: MarkdownEditorTheme,
  resolveResourceUrl: MarkdownResourceResolver,
  readOnly: boolean,
  labels: MarkdownEditorLabels,
): MarkdownEditorSession => ({
  modeCompartment: new Compartment(),
  themeCompartment: new Compartment(),
  readOnlyCompartment: new Compartment(),
  plugins: createDraftlyPlugins(resolveResourceUrl, [], labels),
  loadedOptionalPlugins: new Set(),
  loadingOptionalPlugins: new Set(),
  failedOptionalPlugins: new Set(),
  lineSeparator: value.includes('\r\n') ? '\r\n' : '\n',
  mode,
  theme,
  readOnly,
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
  onContentEdit,
  onSaveShortcut,
  editRequest,
  onEditConsumed,
  onPasteImages,
  onOpenAssets,
  documentKey,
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
  const readOnlyRef = useRef(readOnly)
  const [sessionResourceResolver] = useState(() => createMutableResourceResolver(resolveResourceUrl))

  useEffect(() => {
    editorModeRef.current = mode
    editorThemeRef.current = editorTheme
    readOnlyRef.current = readOnly
    sessionResourceResolver.update(resolveResourceUrl)
  }, [editorTheme, mode, readOnly, resolveResourceUrl, sessionResourceResolver])

  const createSession = useCallback(
    (seedValue: string, initialMode: MarkdownEditorMode, initialTheme: MarkdownEditorTheme, initialReadOnly: boolean) =>
      createMarkdownEditorSession(
        seedValue,
        initialMode,
        initialTheme,
        sessionResourceResolver.resolve,
        initialReadOnly,
        editorLabels,
      ),
    [editorLabels, sessionResourceResolver],
  )
  const [editorView, setEditorView] = useState<EditorView | null>(null)
  const [editorSeedValue, setEditorSeedValue] = useState(value)
  const [editorRevision, setEditorRevision] = useState(0)
  const [editorSession, setEditorSession] = useState(() => createSession(value, mode, editorTheme, readOnly))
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

  const editorLiveValueRef = useRef(value)
  const editorDocumentKeyRef = useRef(documentKey)
  const editorViewRef = useRef<EditorView | null>(null)
  const hasLocalEditRef = useRef(false)
  const lastLocalEditAtRef = useRef(0)
  const composingRef = useRef(false)
  const pendingReconfigureRef = useRef(new Set<() => void>())
  const compositionFrameRef = useRef<number | undefined>(undefined)
  const compositionUnlockFrameRef = useRef<number | undefined>(undefined)
  const onChangeRef = useRef(onChange)
  const onPreviewSyncPositionChangeRef = useRef(onPreviewSyncPositionChange)
  const onCursorPositionChangeRef = useRef(onCursorPositionChange)
  const onEditorViewChangeRef = useRef(onEditorViewChange)
  const onContentEditRef = useRef(onContentEdit)
  const onEditConsumedRef = useRef(onEditConsumed)
  const activeEditorSessionRef = useRef<MarkdownEditorSession | null>(null)
  const configuredEditorSessionRef = useRef<MarkdownEditorSession | null>(null)
  const configuredModeRef = useRef(mode)
  const configuredThemeRef = useRef<MarkdownEditorTheme>(editorTheme)
  const configuredResolverRef = useRef(resolveResourceUrl)
  const configuredReadOnlyRef = useRef(readOnly)
  const lastAppliedEditRequestIdRef = useRef<number | undefined>(undefined)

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

  useEffect(() => {
    onContentEditRef.current = onContentEdit
  }, [onContentEdit])

  useEffect(() => {
    onEditConsumedRef.current = onEditConsumed
  }, [onEditConsumed])

  const isEditorFocused = useCallback(() => {
    const view = editorViewRef.current
    return Boolean(view && (view.hasFocus || view.dom.contains(document.activeElement)))
  }, [])

  const resetEditorDocument = useCallback((nextValue: string, nextDocumentKey = editorDocumentKeyRef.current) => {
    editorDocumentKeyRef.current = nextDocumentKey
    editorLiveValueRef.current = nextValue
    hasLocalEditRef.current = false
    lastLocalEditAtRef.current = 0
    setEditorSeedValue(nextValue)
    setEditorSession(createSession(nextValue, editorModeRef.current, editorThemeRef.current, readOnlyRef.current))
    setEditorRevision((revision) => revision + 1)
  }, [createSession])

  const markLocalValue = useCallback((nextValue: string) => {
    editorLiveValueRef.current = nextValue
    hasLocalEditRef.current = true
    lastLocalEditAtRef.current = Date.now()
  }, [])

  useEffect(() => {
    if (editorDocumentKeyRef.current !== documentKey) {
      resetEditorDocument(value, documentKey)
      return
    }

    if (value === editorLiveValueRef.current) {
      hasLocalEditRef.current = false
      return
    }

    const untouched = !hasLocalEditRef.current && lastLocalEditAtRef.current === 0
    if (untouched && !composingRef.current && !isEditorFocused()) {
      resetEditorDocument(value, editorDocumentKeyRef.current)
    }
  }, [documentKey, isEditorFocused, resetEditorDocument, value])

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
    const selection = view.state.selection.main
    view.dispatch({
      changes: { from: selection.from, to: selection.to, insert: '<br>\n' },
      selection: { anchor: selection.from + 5 },
      scrollIntoView: true,
    })
    dispatchCurrentValue(view)
  }, [dispatchCurrentValue])

  const replaceSelectionInView = useCallback((view: EditorView, action: FormatAction, color = lastTextColor) => {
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
    if (!editorView || readOnlyRef.current) return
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

  useEffect(() => {
    if (!editorView) return undefined
    editorCommandHandlers.set(editorView, { readOnly, save: onSaveShortcut, format: replaceSelectionInView, insertBreak })
    return () => {
      editorCommandHandlers.delete(editorView)
    }
  }, [editorView, insertBreak, onSaveShortcut, readOnly, replaceSelectionInView])

  const editorExtensions = useMemo(
    () => [
      EditorState.lineSeparator.of(editorSession.lineSeparator),
      mobileSafeEditorTheme,
      editorKeymap,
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
      foldGutter: true,
      highlightActiveLine: true,
      highlightActiveLineGutter: true,
      lineNumbers: true,
      history: true,
      defaultKeymap: true,
      historyKeymap: true,
    }),
    [],
  )

  useEffect(() => {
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
      !resolverChanged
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
        ],
        annotations: Transaction.addToHistory.of(false),
      })
      configuredModeRef.current = nextMode
      configuredThemeRef.current = nextTheme
      configuredResolverRef.current = resolveResourceUrl
      configuredReadOnlyRef.current = nextReadOnly
      pendingReconfigurations.delete(applyReconfiguration)
    }
    if (composingRef.current) pendingReconfigurations.add(applyReconfiguration)
    else applyReconfiguration()
    return () => {
      cancelled = true
      pendingReconfigurations.delete(applyReconfiguration)
    }
  }, [editorSession, editorView, mode, readOnly, resolveResourceUrl, resolvedMode])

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

  const runNativeHistory = (command: 'undo' | 'redo') => {
    if (!editorView || readOnlyRef.current) return
    editorView.focus()
    if (command === 'undo') undo(editorView)
    else redo(editorView)
    updateToolbarState(editorView)
  }

  useEffect(() => {
    if (!editorView || !editRequest || readOnly) return undefined
    if (lastAppliedEditRequestIdRef.current === editRequest.id) return undefined

    // Mark the request before dispatching. The dispatch synchronously notifies the
    // controlled parent and can cause this effect to run again before the parent
    // has cleared editRequest.
    lastAppliedEditRequestIdRef.current = editRequest.id

    if (editRequest.kind === 'insert') {
      const selection = editorView.state.selection.main
      editorView.dispatch({
        changes: { from: selection.from, to: selection.to, insert: editRequest.text },
        selection: { anchor: selection.from + editRequest.text.length },
        scrollIntoView: true,
      })
      editorView.focus()
      emitChange(editorView.state.doc.toString(), editorView)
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
          annotations: Transaction.userEvent.of('external'),
        })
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
    return undefined
  }, [editorView, editRequest, emitChange, readOnly])

  useEffect(() => {
    if (!editorView) return undefined
    const handleCompositionStart = () => {
      composingRef.current = true
      window.cancelAnimationFrame(compositionFrameRef.current ?? 0)
      window.cancelAnimationFrame(compositionUnlockFrameRef.current ?? 0)
    }
    const handleCompositionEnd = () => {
      window.cancelAnimationFrame(compositionFrameRef.current ?? 0)
      compositionFrameRef.current = window.requestAnimationFrame(() => {
        const view = editorViewRef.current ?? editorView
        const nextValue = serializeDocument(view)
        markLocalValue(nextValue)
        onContentEditRef.current?.(view.state.doc.lineAt(view.state.selection.main.head).number)
        onChangeRef.current(nextValue)
        compositionUnlockFrameRef.current = window.requestAnimationFrame(() => {
          composingRef.current = false
          compositionUnlockFrameRef.current = undefined
          const pendingReconfigurations = [...pendingReconfigureRef.current]
          pendingReconfigureRef.current.clear()
          for (const reconfigure of pendingReconfigurations) reconfigure()
        })
      })
    }
    editorView.dom.addEventListener('compositionstart', handleCompositionStart)
    editorView.dom.addEventListener('compositionend', handleCompositionEnd)
    return () => {
      editorView.dom.removeEventListener('compositionstart', handleCompositionStart)
      editorView.dom.removeEventListener('compositionend', handleCompositionEnd)
    }
  }, [editorView, markLocalValue, serializeDocument])

  useEffect(() => {
    if (!editorView || !onPasteImages) return undefined
    const handlePaste = (event: ClipboardEvent) => {
      if (readOnlyRef.current) return
      const files = extractImageFilesFromPasteEvent(event)
      if (files.length === 0) return
      event.preventDefault()
      onPasteImages(files)
    }
    editorView.dom.addEventListener('paste', handlePaste)
    return () => editorView.dom.removeEventListener('paste', handlePaste)
  }, [editorView, onPasteImages])

  const handleUpdate = (update: ViewUpdate) => {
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

  return (
    <div className={styles.shell}>
      <Overflow minimumVisible={1} padding={toolbarOverflowReserve} overflowDirection="end">
      <Toolbar className={styles.toolbar} size="small" aria-label={t('editor.toolbarLabel')}>
        <ToolbarGroup aria-label={t('editor.toolbar.historyGroup')}>
          <OverflowItem id="undo" priority={0}><ToolbarButton label={t('editor.undo')} disabled={readOnly || !toolbarState.canUndo} icon={<ArrowUndoRegular />} onClick={() => runNativeHistory('undo')} /></OverflowItem>
          <OverflowItem id="redo" priority={0}><ToolbarButton label={t('editor.redo')} disabled={readOnly || !toolbarState.canRedo} icon={<ArrowRedoRegular />} onClick={() => runNativeHistory('redo')} /></OverflowItem>
        </ToolbarGroup>
        <ToolbarDivider />
        <ToolbarGroup aria-label={t('editor.toolbar.textGroup')}>
          <OverflowItem id="bold" priority={100}><ToolbarButton label={t('editor.bold')} shortcut={formatShortcut('B')} pressed={toolbarState.bold} disabled={readOnly} icon={<TextBoldRegular />} onClick={() => replaceSelection('bold')} /></OverflowItem>
          <OverflowItem id="italic" priority={95}><ToolbarButton label={t('editor.italic')} shortcut={formatShortcut('I')} pressed={toolbarState.italic} disabled={readOnly} icon={<TextItalicRegular />} onClick={() => replaceSelection('italic')} /></OverflowItem>
          <OverflowItem id="underline" priority={60}><ToolbarButton label={t('editor.underline')} shortcut={formatShortcut('U')} pressed={toolbarState.underline} disabled={readOnly} icon={<TextUnderlineRegular />} onClick={() => replaceSelection('underline')} /></OverflowItem>
          <OverflowItem id="strikethrough" priority={55}><ToolbarButton label={t('editor.strikethrough')} shortcut={formatShortcut('D')} pressed={toolbarState.strikethrough} disabled={readOnly} icon={<TextStrikethroughRegular />} onClick={() => replaceSelection('strikethrough')} /></OverflowItem>
          <OverflowItem id="inline-code" priority={70}><ToolbarButton label={t('editor.inlineCode')} shortcut={formatShortcut('`')} disabled={readOnly} icon={<CodeRegular />} onClick={() => replaceSelection('inlineCode')} /></OverflowItem>
          <OverflowItem id="link" priority={85}><ToolbarButton label={t('editor.link')} disabled={readOnly} icon={<LinkRegular />} onClick={() => replaceSelection('link')} /></OverflowItem>
          <OverflowItem id="highlight" priority={45}><ToolbarButton label={t('editor.highlight')} shortcut={formatShortcut('H')} pressed={toolbarState.highlight} disabled={readOnly} icon={<HighlightRegular />} onClick={() => replaceSelection('highlight')} /></OverflowItem>
        </ToolbarGroup>
        <ToolbarDivider />
        <ToolbarGroup aria-label={t('editor.toolbar.structureGroup')}>
          <OverflowItem id="heading" priority={80}><ToolbarButton label={t('editor.heading')} disabled={readOnly} icon={<TextHeader1Regular />} onClick={() => replaceSelection('heading')} /></OverflowItem>
          <OverflowItem id="unordered-list" priority={75}><ToolbarButton label={t('editor.unorderedList')} disabled={readOnly} icon={<TextBulletListRegular />} onClick={() => replaceSelection('unorderedList')} /></OverflowItem>
          <OverflowItem id="ordered-list" priority={58}><ToolbarButton label={t('editor.orderedList')} disabled={readOnly} icon={<TextNumberListLtrRegular />} onClick={() => replaceSelection('orderedList')} /></OverflowItem>
          <OverflowItem id="task-list" priority={40}><ToolbarButton label={t('editor.taskList')} disabled={readOnly} icon={<CheckboxCheckedRegular />} onClick={() => replaceSelection('taskList')} /></OverflowItem>
          <OverflowItem id="quote" priority={50}><ToolbarButton label={t('editor.quote')} shortcut={formatShortcut('E')} disabled={readOnly} icon={<TextQuoteRegular />} onClick={() => replaceSelection('quote')} /></OverflowItem>
          <OverflowItem id="horizontal-rule" priority={25}><ToolbarButton label={t('editor.horizontalRule')} disabled={readOnly} icon={<DividerShortRegular />} onClick={() => replaceSelection('horizontalRule')} /></OverflowItem>
          <OverflowItem id="table" priority={35}><ToolbarButton label={t('editor.table')} disabled={readOnly} icon={<TableRegular />} onClick={() => replaceSelection('table')} /></OverflowItem>
          <OverflowItem id="code-block" priority={65}><ToolbarButton label={t('editor.codeBlock')} disabled={readOnly} icon={<CodeBlockRegular />} onClick={() => replaceSelection('codeBlock')} /></OverflowItem>
        </ToolbarGroup>
        <ToolbarDivider />
        <ToolbarGroup aria-label={t('editor.toolbar.insertGroup')}>
          <OverflowItem id="image" priority={30}><ToolbarButton label={t('editor.images')} disabled={readOnly || !onOpenAssets} icon={<ImageRegular />} onClick={() => onOpenAssets?.()} /></OverflowItem>
          <OverflowItem id="math" priority={20}><ToolbarButton label={t('editor.insertMath')} disabled={readOnly} icon={<MathFormulaRegular />} onClick={() => replaceSelection('math')} /></OverflowItem>
          <OverflowItem id="mermaid" priority={15}><ToolbarButton label={t('editor.insertMermaid')} disabled={readOnly} icon={<FlowchartRegular />} onClick={() => replaceSelection('mermaid')} /></OverflowItem>
        </ToolbarGroup>
        <OverflowItem id="text-color" pinned>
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
          items={[
            { id: 'undo', label: t('editor.undo'), onClick: () => runNativeHistory('undo') },
            { id: 'redo', label: t('editor.redo'), onClick: () => runNativeHistory('redo') },
            { id: 'bold', label: t('editor.bold'), onClick: () => replaceSelection('bold') },
            { id: 'italic', label: t('editor.italic'), onClick: () => replaceSelection('italic') },
            { id: 'underline', label: t('editor.underline'), onClick: () => replaceSelection('underline') },
            { id: 'strikethrough', label: t('editor.strikethrough'), onClick: () => replaceSelection('strikethrough') },
            { id: 'inline-code', label: t('editor.inlineCode'), onClick: () => replaceSelection('inlineCode') },
            { id: 'code-block', label: t('editor.codeBlock'), onClick: () => replaceSelection('codeBlock') },
            { id: 'quote', label: t('editor.quote'), onClick: () => replaceSelection('quote') },
            { id: 'link', label: t('editor.link'), onClick: () => replaceSelection('link') },
            { id: 'highlight', label: t('editor.highlight'), onClick: () => replaceSelection('highlight') },
            { id: 'heading', label: t('editor.heading'), onClick: () => replaceSelection('heading') },
            { id: 'unordered-list', label: t('editor.unorderedList'), onClick: () => replaceSelection('unorderedList') },
            { id: 'ordered-list', label: t('editor.orderedList'), onClick: () => replaceSelection('orderedList') },
            { id: 'task-list', label: t('editor.taskList'), onClick: () => replaceSelection('taskList') },
            { id: 'horizontal-rule', label: t('editor.horizontalRule'), onClick: () => replaceSelection('horizontalRule') },
            { id: 'table', label: t('editor.table'), onClick: () => replaceSelection('table') },
            { id: 'image', label: t('editor.images'), onClick: () => onOpenAssets?.() },
            { id: 'math', label: t('editor.insertMath'), onClick: () => replaceSelection('math') },
            { id: 'mermaid', label: t('editor.insertMermaid'), onClick: () => replaceSelection('mermaid') },
          ]}
        />
      </Toolbar>
      </Overflow>
      <CodeMirror
        key={editorInstanceKey}
        className={styles.root}
        value={editorSeedValue}
        height="100%"
        theme="none"
        extensions={editorExtensions}
        onChange={handleChange}
        onCreateEditor={(view) => {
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
    </div>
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
    <FluentToolbarButton ref={ref} appearance="subtle" icon={buttonIcon} onClick={onClick} disabled={disabled} aria-pressed={pressed} aria-label={tooltip} title={tooltip} />
  )
})

type ToolbarOverflowCommand = { id: string; label: string; onClick: () => void }

function ToolbarOverflowMenu({ label, items }: { label: string; items: ToolbarOverflowCommand[] }) {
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

function ToolbarOverflowMenuItem({ id, label, onClick }: ToolbarOverflowCommand) {
  const isVisible = useIsOverflowItemVisible(id)
  return isVisible ? null : <MenuItem onClick={onClick}>{label}</MenuItem>
}
