import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { type EditorState, StateField, type Extension, type Range } from '@codemirror/state'
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { Decoration, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from '@codemirror/view'
import { draftly, ThemeEnum, type DecorationContext, type DraftlyPlugin } from 'draftly/editor'
import {
  CodePlugin,
  HeadingPlugin,
  HRPlugin,
  ImagePlugin,
  InlinePlugin,
  LinkPlugin,
  ListPlugin,
  ParagraphPlugin,
  QuotePlugin,
} from 'draftly/plugins'
import { resolveWidgetRange, safeUrl } from 'draftly/lib'
import MarkdownIt from 'markdown-it'
import type { ResolvedMarkdownResourceUrl } from '../lib/markdownResource'
import { sanitizeMarkdownHtml } from '../lib/markdownSanitizer'
import { HexoNotelPlugin } from './plugins/hexoNotel'
import { FrontMatterPlugin } from './plugins/frontMatter'
import { htmlBlockDecorationField, InlineHTMLPlugin } from './plugins/htmlBlocks'
import { containBlockWidget, observeWidgetSize } from './plugins/widgetMeasure'
import { markdownParseRefreshExtension } from './plugins/markdownParseRefresh'
import { refreshMarkdownBlockDecorations } from './plugins/markdownParseRefresh'
import { StableTablePlugin } from './plugins/stableTable'

export type MarkdownEditorMode = 'live' | 'source' | 'split' | 'preview'
export type MarkdownEditorTheme = 'light' | 'dark'
export type MarkdownResourceResolver = (src: string) => ResolvedMarkdownResourceUrl
export type MarkdownEditorLabels = {
  openLink: string
  linkToTemplate: string
  image: string
  imageNotFoundTemplate: string
  publicAsset: string
  frontMatter: string
  date: string
  updated: string
  tags: string
  categories: string
  published: string
  unpublished: string
}

const defaultEditorLabels: MarkdownEditorLabels = {
  openLink: 'Open link',
  linkToTemplate: 'Link to {{url}}',
  image: 'Image',
  imageNotFoundTemplate: 'Image not found: {{source}}',
  publicAsset: 'PUBLIC',
  frontMatter: 'YAML front matter',
  date: 'Date',
  updated: 'Updated',
  tags: 'Tags',
  categories: 'Categories',
  published: 'Published',
  unpublished: 'Unpublished',
}

// CodeMirror's fallback highlighting targets light backgrounds. Source and
// split modes need an explicit palette that follows the editor theme.
function markdownSourceHighlight(theme: MarkdownEditorTheme) {
  const dark = theme === 'dark'
  return syntaxHighlighting(HighlightStyle.define([
    { tag: tags.heading, color: dark ? '#8cc8ff' : '#075a9c', fontWeight: 'bold' },
    { tag: tags.link, color: dark ? '#a9d4ff' : '#075a9c', textDecoration: 'underline' },
    { tag: [tags.url, tags.contentSeparator], color: dark ? '#80c4ff' : '#005a9e' },
    { tag: [tags.processingInstruction, tags.meta, tags.list], color: dark ? '#b0b9c1' : '#525e68' },
    { tag: tags.monospace, color: dark ? '#f1c88c' : '#805000' },
    { tag: [tags.string, tags.labelName], color: dark ? '#a8d8a8' : '#28632d' },
    { tag: tags.quote, color: dark ? '#b6c9b1' : '#435f3d' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.strong, fontWeight: 'bold' },
    { tag: tags.strikethrough, textDecoration: 'line-through' },
  ]))
}

type SafeResource = {
  url: string
  fallbackUrl?: string
  publicAsset: boolean
}
type ResourceImageSource = SafeResource & {
  from: number
  to: number
  lineFrom: number
  lineTo: number
  label: string
  title?: string
  standalone: boolean
  markers: { from: number; to: number }[]
  labelRange: { from: number; to: number } | undefined
  urlRange: { from: number; to: number } | undefined
}
type ResourceImageFieldValue = {
  images: ResourceImageSource[]
  active: string
  decorations: import('@codemirror/view').DecorationSet
}

type LinkChildLike = { name: string; from: number; to: number; nextSibling: LinkChildLike | null }
type LinkNodeLike = { node: { firstChild: LinkChildLike | null; getChild: (name: string) => LinkChildLike | null } }
type LinkParts = { label: string; url: string; title?: string }
type LinkReference = { url: string; title?: string }

const referenceDefinitions = new WeakMap<object, Map<string, LinkReference>>()
const resourceImageCleanups = new WeakMap<HTMLElement, () => void>()
const inlineMarkdown = new MarkdownIt({ html: false, linkify: false })

function unescapeMarkdown(value: string) {
  return value.replace(/\\([!"#$%&'()*+,-./:;<=>?@[\\\]^_`{|}~])/g, '$1')
}

function normalizeReferenceLabel(value: string) {
  return unescapeMarkdown(value).trim().replace(/\s+/g, ' ').toLowerCase()
}

function getReferenceDefinitions(doc: EditorState['doc']) {
  const cached = referenceDefinitions.get(doc)
  if (cached) return cached
  const definitions = new Map<string, LinkReference>()
  const referenceLine = /^ {0,3}\[([^\]]+)\]:[ \t]*(?:<((?:\\.|[^>])*)>|((?:\\.|[^\s])+))(?:[ \t]+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?[ \t]*$/
  for (let line = 1; line <= doc.lines; line += 1) {
    const match = doc.line(line).text.match(referenceLine)
    if (!match) continue
    const label = normalizeReferenceLabel(match[1] ?? '')
    if (!label || definitions.has(label)) continue
    definitions.set(label, {
      url: unescapeMarkdown(match[2] ?? match[3] ?? ''),
      title: unescapeMarkdown(match[4] ?? match[5] ?? match[6] ?? ''),
    })
  }
  referenceDefinitions.set(doc, definitions)
  return definitions
}

function parseLinkNode(state: EditorState, node: LinkNodeLike): LinkParts | null {
  const marks: LinkChildLike[] = []
  for (let child = node.node.firstChild; child; child = child.nextSibling) {
    if (child.name === 'LinkMark') marks.push(child)
  }
  if (marks.length < 2) return null
  const label = state.sliceDoc(marks[0]!.to, marks[1]!.from)
  const urlNode = node.node.getChild('URL')
  const titleNode = node.node.getChild('LinkTitle')
  if (urlNode) {
    let url = state.sliceDoc(urlNode.from, urlNode.to)
    if (url.startsWith('<') && url.endsWith('>')) url = url.slice(1, -1)
    const rawTitle = titleNode ? state.sliceDoc(titleNode.from, titleNode.to) : ''
    return { label, url: unescapeMarkdown(url), title: rawTitle.length >= 2 ? unescapeMarkdown(rawTitle.slice(1, -1)) : undefined }
  }
  const referenceNode = node.node.getChild('LinkLabel')
  const referenceText = referenceNode ? state.sliceDoc(referenceNode.from, referenceNode.to) : ''
  const reference = getReferenceDefinitions(state.doc).get(normalizeReferenceLabel(referenceText.slice(1, -1) || label))
  return reference ? { label, url: reference.url, title: reference.title } : null
}

function resolveSafeResource(
  src: string,
  resolve: MarkdownResourceResolver,
  allowDataImage: boolean,
): SafeResource | null {
  const result = resolve(src)
  const value = typeof result === 'string' ? { url: result } : result
  const safe = (url: string | undefined, trustedLocal: boolean) => {
    if (!url) return ''
    if (trustedLocal && url.startsWith('blob:')) return url
    const supportedSource =
      value.resolved === true ||
      /^(?:https?:)?\/\//i.test(url) ||
      /^(?:mailto|tel):/i.test(url) ||
      url.startsWith('#') ||
      (allowDataImage && /^data:image\//i.test(url))
    if (!supportedSource) return ''
    return safeUrl(url, { allowDataImages: allowDataImage })
  }
  const url = safe(value.url, value.trustedLocalUrl === true)
  if (!url) return null
  const fallbackUrl = value.fallbackUrl
    ? safe(value.fallbackUrl, value.trustedFallbackUrl === true || value.resolved === true) || undefined
    : undefined
  return { url, fallbackUrl, publicAsset: Boolean(value.publicAsset) }
}

class ResourceImageWidget extends WidgetType {
  readonly url: string
  readonly fallbackUrl: string | undefined
  readonly alt: string
  readonly from: number
  readonly to: number
  readonly title: string | undefined
  readonly publicAsset: boolean
  readonly imageLabel: string
  readonly imageNotFoundTemplate: string
  readonly publicAssetLabel: string
  readonly standalone: boolean

  constructor(
    url: string,
    fallbackUrl: string | undefined,
    alt: string,
    from: number,
    to: number,
    title?: string,
    publicAsset = false,
    labels: MarkdownEditorLabels = defaultEditorLabels,
    standalone = false,
  ) {
    super()
    this.url = url
    this.fallbackUrl = fallbackUrl
    this.alt = alt
    this.from = from
    this.to = to
    this.title = title
    this.publicAsset = publicAsset
    this.imageLabel = labels.image
    this.imageNotFoundTemplate = labels.imageNotFoundTemplate
    this.publicAssetLabel = labels.publicAsset
    this.standalone = standalone
  }

  override eq(other: ResourceImageWidget): boolean {
    return other.url === this.url &&
      other.fallbackUrl === this.fallbackUrl &&
      other.alt === this.alt &&
      other.title === this.title &&
      other.publicAsset === this.publicAsset &&
      other.imageLabel === this.imageLabel &&
      other.imageNotFoundTemplate === this.imageNotFoundTemplate &&
      other.publicAssetLabel === this.publicAssetLabel
      && other.standalone === this.standalone
  }

  override get estimatedHeight() {
    return this.standalone ? 220 : -1
  }

  toDOM(view: EditorView) {
    const figure = this.standalone ? document.createElement('figure') : document.createElement('span')
    figure.className = this.standalone ? 'cm-draftly-image-figure' : 'cm-draftly-image-inline'
    figure.setAttribute('role', this.standalone ? 'figure' : 'img')
    figure.setAttribute('aria-label', this.title || this.alt || this.imageLabel)
    figure.style.cursor = 'pointer'
    const onClick = (event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const range = resolveWidgetRange(view, figure, ['Image']) ?? { from: this.from, to: this.to }
      view.dispatch({ selection: { anchor: range.from, head: range.to }, scrollIntoView: true })
      view.focus()
    }
    figure.addEventListener('click', onClick)

    const image = document.createElement('img')
    image.className = 'cm-draftly-image'
    image.src = this.url
    image.alt = this.alt
    image.loading = 'lazy'
    image.decoding = 'async'
    if (this.title) image.title = this.title
    image.onerror = () => {
      if (this.fallbackUrl && image.dataset.fallbackApplied !== 'true') {
        image.dataset.fallbackApplied = 'true'
        image.src = this.fallbackUrl
        return
      }
      image.style.display = 'none'
      if (figure.querySelector('.cm-draftly-image-error')) return
      const error = document.createElement('span')
      error.className = 'cm-draftly-image-error'
      error.setAttribute('role', 'alert')
      error.textContent = this.imageNotFoundTemplate.replace('{{source}}', this.alt || this.url)
      figure.appendChild(error)
    }
    figure.appendChild(image)

    if (this.title && this.standalone) {
      const caption = document.createElement('figcaption')
      caption.textContent = this.title
      figure.appendChild(caption)
    }
    if (this.publicAsset) {
      const badge = document.createElement('span')
      badge.className = 'cm-draftly-image-public-badge'
      badge.textContent = this.publicAssetLabel
      figure.appendChild(badge)
    }
    const dom = this.standalone ? containBlockWidget(figure) : figure
    const cleanupMeasure = observeWidgetSize(view, dom)
    resourceImageCleanups.set(dom, () => {
      figure.removeEventListener('click', onClick)
      image.onerror = null
      cleanupMeasure()
    })
    return dom
  }

  override destroy(dom: HTMLElement) {
    resourceImageCleanups.get(dom)?.()
    resourceImageCleanups.delete(dom)
  }

  override ignoreEvent(event: Event): boolean {
    return event.type !== 'click'
  }
}

const imageDecorations = {
  marker: Decoration.mark({ class: 'cm-draftly-image-marker' }),
  alt: Decoration.mark({ class: 'cm-draftly-image-alt' }),
  url: Decoration.mark({ class: 'cm-draftly-image-url' }),
}

class ResourceImagePlugin extends ImagePlugin {
  private readonly resolve: MarkdownResourceResolver
  private readonly labels: MarkdownEditorLabels
  private readonly field: StateField<ResourceImageFieldValue>

  constructor(resolve: MarkdownResourceResolver, labels: MarkdownEditorLabels) {
    super()
    this.resolve = resolve
    this.labels = labels
    this.field = StateField.define({
      create: (state) => this.buildField(state, this.readImages(state)),
      update: (value, transaction) => {
        if (transaction.docChanged || transaction.reconfigured || transaction.effects.some((effect) => effect.is(refreshMarkdownBlockDecorations))) return this.buildField(transaction.state, this.readImages(transaction.state))
        if (transaction.startState.selection.eq(transaction.state.selection)) return value
        const active = this.activeImages(transaction.state, value.images)
        return active === value.active ? value : this.buildField(transaction.state, value.images)
      },
      provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
    })
  }

  override getExtensions() {
    return [this.field]
  }

  override buildDecorations(): void {}

  private readImages(state: EditorState): ResourceImageSource[] {
    const tree = syntaxTree(state)
    const images: ResourceImageSource[] = []
    tree.iterate({
      enter: (node) => {
        if (node.name !== 'Image') return
        const from = node.from
        const to = node.to
        const parsed = parseLinkNode(state, node as LinkNodeLike)
        if (!parsed) return
        const resource = resolveSafeResource(parsed.url, this.resolve, true)
        if (!resource) return
        const firstLine = state.doc.lineAt(from)
        const lastLine = state.doc.lineAt(Math.max(from, to - 1))
        const prefix = state.sliceDoc(firstLine.from, from)
        const suffix = state.sliceDoc(to, lastLine.to)
        const standalone = firstLine.number === lastLine.number && !prefix.trim() && !suffix.trim()
        const markers: { from: number; to: number }[] = []
        let urlRange: { from: number; to: number } | undefined
        for (let child = node.node.firstChild; child; child = child.nextSibling) {
          if (child.name === 'LinkMark') markers.push({ from: child.from, to: child.to })
          if (child.name === 'URL') urlRange = { from: child.from, to: child.to }
        }
        images.push({
          ...resource,
          from,
          to,
          lineFrom: standalone ? firstLine.from : from,
          lineTo: standalone ? firstLine.to : to,
          label: parsed.label,
          title: parsed.title,
          standalone,
          markers,
          labelRange: markers.length > 1 && markers[0]!.to < markers[1]!.from
            ? { from: markers[0]!.to, to: markers[1]!.from }
            : undefined,
          urlRange,
        })
      },
    })
    return images
  }

  private activeImages(state: EditorState, images: ResourceImageSource[]) {
    return images.filter((image) => state.selection.ranges.some((range) => range.empty
      ? range.head >= image.from && range.head <= image.to
      : range.from < image.to && range.to > image.from)).map((image) => `${image.from}:${image.to}`).join(',')
  }

  private buildField(state: EditorState, images: ResourceImageSource[]): ResourceImageFieldValue {
    const active = this.activeImages(state, images)
    const activeRanges = new Set(active ? active.split(',') : [])
    const decorations: Range<Decoration>[] = []
    for (const image of images) {
      if (activeRanges.has(`${image.from}:${image.to}`)) {
        for (const marker of image.markers) decorations.push(imageDecorations.marker.range(marker.from, marker.to))
        if (image.labelRange) decorations.push(imageDecorations.alt.range(image.labelRange.from, image.labelRange.to))
        if (image.urlRange) decorations.push(imageDecorations.url.range(image.urlRange.from, image.urlRange.to))
        continue
      }
      const widget = new ResourceImageWidget(image.url, image.fallbackUrl, image.label, image.from, image.to, image.title, image.publicAsset, this.labels, image.standalone)
      if (image.standalone) {
        decorations.push(Decoration.replace({ widget, block: true }).range(image.lineFrom, image.lineTo))
      } else {
        decorations.push(Decoration.replace({ widget }).range(image.from, image.to))
      }
    }
    return { images, active, decorations: Decoration.set(decorations, true) }
  }
}

class ResourceLinkWidget extends WidgetType {
  readonly text: string
  readonly url: string
  readonly from: number
  readonly to: number
  readonly title: string | undefined
  readonly openLinkLabel: string
  readonly linkToTemplate: string

  constructor(
    text: string,
    url: string,
    from: number,
    to: number,
    title?: string,
    openLinkLabel = 'Open link',
    linkToTemplate = 'Link to {{url}}',
  ) {
    super()
    this.text = text
    this.url = url
    this.from = from
    this.to = to
    this.title = title
    this.openLinkLabel = openLinkLabel
    this.linkToTemplate = linkToTemplate
  }

  override eq(other: ResourceLinkWidget): boolean {
    return other.text === this.text && other.url === this.url && other.title === this.title && other.openLinkLabel === this.openLinkLabel && other.linkToTemplate === this.linkToTemplate
  }

  toDOM(view: EditorView) {
    const span = document.createElement('span')
    span.className = 'cm-draftly-link-styled'
    span.style.cursor = 'pointer'
    span.title = this.title ? `${this.title} — ${this.url}` : this.url
    span.setAttribute('aria-label', this.linkToTemplate.replace('{{url}}', this.url))

    const label = document.createElement('span')
    label.className = 'cm-draftly-link-label'
    label.innerHTML = sanitizeMarkdownHtml(inlineMarkdown.renderInline(this.text))
    span.appendChild(label)

    const openLink = document.createElement('a')
    openLink.className = 'cm-draftly-link-open'
    openLink.href = this.url
    openLink.target = '_blank'
    openLink.rel = 'noopener noreferrer'
    openLink.textContent = '↗'
    openLink.title = this.openLinkLabel
    openLink.setAttribute('aria-label', `${this.openLinkLabel}: ${this.url}`)
    openLink.addEventListener('click', (event) => {
      if (event.button === 0 && (event.ctrlKey || event.metaKey)) {
        event.preventDefault()
        event.stopPropagation()
        window.open(this.url, '_blank', 'noopener,noreferrer')
        return
      }
      event.stopPropagation()
    })
    span.appendChild(openLink)

    const tooltip = document.createElement('span')
    tooltip.className = 'cm-draftly-link-tooltip'
    tooltip.textContent = this.url
    span.appendChild(tooltip)
    span.addEventListener('mousedown', (event) => {
      if (event.button === 0 && (event.ctrlKey || event.metaKey)) event.stopPropagation()
    })
    span.addEventListener('mouseenter', () => tooltip.classList.add('cm-draftly-link-tooltip-visible'))
    span.addEventListener('mouseleave', () => tooltip.classList.remove('cm-draftly-link-tooltip-visible'))
    span.addEventListener('click', (event) => {
      if (event.button === 0 && (event.ctrlKey || event.metaKey)) {
        event.preventDefault()
        event.stopPropagation()
        window.open(this.url, '_blank', 'noopener,noreferrer')
        return
      }
      event.preventDefault()
      event.stopPropagation()
      const range = resolveWidgetRange(view, span, ['Link']) ?? { from: this.from, to: this.to }
      view.dispatch({ selection: { anchor: range.from, head: range.to }, scrollIntoView: true })
      view.focus()
    })
    return span
  }

  override ignoreEvent(event: Event): boolean {
    return event.type !== 'click' && event.type !== 'mouseenter' && event.type !== 'mouseleave'
  }
}

const linkDecorations = {
  text: Decoration.mark({ class: 'cm-draftly-link-text' }),
  marker: Decoration.mark({ class: 'cm-draftly-link-marker' }),
  url: Decoration.mark({ class: 'cm-draftly-link-url' }),
  hidden: Decoration.mark({ class: 'cm-draftly-link-hidden' }),
}

class ResourceLinkPlugin extends LinkPlugin {
  private readonly resolve: MarkdownResourceResolver
  private readonly labels: MarkdownEditorLabels

  constructor(resolve: MarkdownResourceResolver, labels: MarkdownEditorLabels) {
    super()
    this.resolve = resolve
    this.labels = labels
  }

  override buildDecorations(ctx: DecorationContext): void {
    const { view, decorations } = ctx
    ctx.iterateVisible({
      enter: (node) => {
        if (node.name !== 'Link') return
        const { from, to } = node
        const parsed = parseLinkNode(view.state, node)
        if (!parsed) return
        const resource = resolveSafeResource(parsed.url, this.resolve, false)
        if (!resource) return

        if (ctx.selectionOverlapsRange(from, to)) {
          const marks: LinkChildLike[] = []
          for (let child = node.node.firstChild; child; child = child.nextSibling) {
            if (child.name === 'LinkMark') marks.push(child)
            if (child.name === 'URL') decorations.push(linkDecorations.url.range(child.from, child.to))
          }
          if (marks.length > 0) decorations.push(linkDecorations.marker.range(marks[0]!.from, marks[0]!.to))
          if (marks.length > 1) {
            if (marks[0]!.to < marks[1]!.from) decorations.push(linkDecorations.text.range(marks[0]!.to, marks[1]!.from))
            for (const mark of marks.slice(1)) decorations.push(linkDecorations.marker.range(mark.from, mark.to))
          }
          return
        }

        decorations.push(linkDecorations.hidden.range(from, to))
        decorations.push(
          Decoration.replace({
            widget: new ResourceLinkWidget(parsed.label, resource.url, from, to, parsed.title, this.labels.openLink, this.labels.linkToTemplate),
          }).range(from, to),
        )
      },
    })
  }
}

/**
 * Return a fresh, editor-owned plugin set. StableTablePlugin keeps Draftly's table
 * parser and commands while moving layout-changing row decorations into a StateField.
 */
export function createDraftlyPlugins(
  resolve: MarkdownResourceResolver,
  extensionPlugins: DraftlyPlugin[] = [],
  labels: MarkdownEditorLabels = defaultEditorLabels,
): DraftlyPlugin[] {
  return [
    new ParagraphPlugin(),
    new HeadingPlugin(),
    new InlinePlugin(),
    new ResourceLinkPlugin(resolve, labels),
    new ListPlugin(),
    new StableTablePlugin(),
    new InlineHTMLPlugin(),
    new ResourceImagePlugin(resolve, labels),
    new CodePlugin(),
    new QuotePlugin(),
    new HRPlugin(),
    new HexoNotelPlugin(resolve),
    new FrontMatterPlugin(labels),
    ...extensionPlugins,
  ]
}

export function createMarkdownModeExtensions(
  mode: MarkdownEditorMode,
  theme: MarkdownEditorTheme,
  plugins: DraftlyPlugin[],
): Extension {
  for (const plugin of plugins) {
    const themedPlugin = plugin as DraftlyPlugin & { configureTheme?: (theme: 'default' | 'dark') => void }
    themedPlugin.configureTheme?.(theme === 'dark' ? 'dark' : 'default')
  }
  if (mode !== 'live') {
    const sourceExtensions = plugins
      .filter((plugin) => ['inline', 'hexo-notel', 'front-matter'].includes(plugin.name))
      .map((plugin) => plugin.getMarkdownConfig())
      .filter((config): config is NonNullable<typeof config> => config !== null)
    return [
      markdown({
        base: markdownLanguage,
        extensions: sourceExtensions,
      }),
      markdownSourceHighlight(theme),
      EditorView.lineWrapping,
    ]
  }
  return [draftly({
    theme: theme === 'dark' ? ThemeEnum.DARK : ThemeEnum.LIGHT,
    baseStyles: true,
    plugins,
    defaultKeybindings: false,
    history: false,
    indentWithTab: false,
    highlightActiveLine: false,
    lineWrapping: true,
    onPluginError: (plugin, error) => console.error(`Draftly ${plugin} plugin failed`, error),
  }), markdownParseRefreshExtension(), htmlBlockDecorationField, liveCursorScrollExtension]
}

/** Keep the live-rendered caret at the same screen position while editing. */
const liveCursorScrollExtension = ViewPlugin.fromClass(class {
  private readonly view: EditorView
  private editFrame: number | undefined
  private measureFrame: number | undefined
  private pendingCaretTop: number | undefined
  private caretTop: number | undefined

  constructor(view: EditorView) {
    this.view = view
    this.caretTop = this.readCaretTop(view, view.state.selection.main.head)
    view.scrollDOM.addEventListener('scroll', this.handleScroll, { passive: true })
  }

  private handleScroll = () => {
    if (this.editFrame !== undefined) return
    const top = this.readCaretTop(this.view, this.view.state.selection.main.head)
    if (top !== undefined) this.caretTop = top
  }

  private readCaretTop(view: EditorView, position: number) {
    return view.coordsAtPos(position)?.top
  }

  private scheduleMeasure() {
    if (this.measureFrame !== undefined) window.cancelAnimationFrame(this.measureFrame)
    this.measureFrame = window.requestAnimationFrame(() => {
      this.measureFrame = undefined
      this.caretTop = this.readCaretTop(this.view, this.view.state.selection.main.head)
    })
  }

  update(update: ViewUpdate) {
    const view = update.view
    if (update.docChanged && view.hasFocus) {
      if (this.measureFrame !== undefined) window.cancelAnimationFrame(this.measureFrame)
      this.measureFrame = undefined
      if (this.editFrame === undefined) {
        this.pendingCaretTop = this.caretTop ?? this.readCaretTop(view, update.startState.selection.main.head)
        this.editFrame = window.requestAnimationFrame(() => {
          this.editFrame = undefined
          if (!view.dom.isConnected || !view.hasFocus) return
          const position = view.state.selection.main.head
          const top = this.readCaretTop(view, position)
          if (top !== undefined && this.pendingCaretTop !== undefined) {
            view.scrollDOM.scrollTop += top - this.pendingCaretTop
          }
          this.pendingCaretTop = undefined
          this.caretTop = this.readCaretTop(view, position)
        })
      }
      return
    }

    if (update.selectionSet) {
      if (this.editFrame !== undefined) window.cancelAnimationFrame(this.editFrame)
      this.editFrame = undefined
      this.pendingCaretTop = undefined
      this.scheduleMeasure()
    }
  }

  destroy() {
    this.view.scrollDOM.removeEventListener('scroll', this.handleScroll)
    if (this.editFrame !== undefined) window.cancelAnimationFrame(this.editFrame)
    if (this.measureFrame !== undefined) window.cancelAnimationFrame(this.measureFrame)
  }
})

export function createFluentEditorTheme(theme: MarkdownEditorTheme): Extension {
  const dark = theme === 'dark'
  return EditorView.theme(
    {
      '&': {
        color: 'var(--colorNeutralForeground1)',
        backgroundColor: 'var(--colorNeutralBackground1)',
      },
      '&.cm-focused': { outline: 'none' },
      '.cm-content': { caretColor: 'var(--colorNeutralForeground1)' },
      '&.cm-draftly .cm-content': { paddingBottom: '30vh !important' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--colorNeutralForeground1)' },
      '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
        backgroundColor: 'var(--colorBrandBackground2)',
      },
      '.cm-gutters': {
        color: 'var(--colorNeutralForeground3)',
        backgroundColor: 'var(--colorNeutralBackground1)',
        borderRight: '1px solid var(--colorNeutralStroke2)',
      },
      '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--colorNeutralBackground2)' },
      // Hidden fence markers still have document line numbers. Keep those lines
      // tall enough for the gutter even when their text is replaced in preview.
      '.cm-draftly-code-block-line-start, .cm-draftly-code-block-line-end': {
        minHeight: '1.5em',
      },
      '&.cm-draftly': {
        '--draftly-font-sans': 'var(--fontFamilyBase)',
        '--draftly-font-mono': 'var(--fontFamilyMonospace)',
        '--draftly-color-text': 'var(--colorNeutralForeground1)',
        '--draftly-color-muted': 'var(--colorNeutralForeground3)',
        '--draftly-color-link': 'var(--colorBrandForegroundLink)',
        '--draftly-color-link-hover': 'var(--colorBrandForegroundLinkHover)',
        '--draftly-color-success': 'var(--colorStatusSuccessForeground1)',
        '--draftly-color-danger': 'var(--colorStatusDangerForeground1)',
        '--draftly-color-border': 'var(--colorNeutralStroke1)',
        '--draftly-color-surface': 'var(--colorNeutralBackground1)',
        '--draftly-color-surface-raised': 'var(--colorNeutralBackground2)',
        '--draftly-surface-code': 'var(--colorNeutralBackground3)',
        '--draftly-surface-code-inline': 'var(--colorNeutralBackground4)',
        '--draftly-surface-code-header': 'var(--colorNeutralBackground3)',
        '--draftly-surface-code-caption': 'var(--colorNeutralBackground3)',
        '--draftly-surface-header': 'var(--colorNeutralBackground2)',
        '--draftly-surface-stripe': 'var(--colorNeutralBackground2)',
        '--draftly-surface-hover': 'var(--colorNeutralBackground3)',
        '--draftly-color-tooltip-bg': 'var(--colorNeutralBackgroundInverted)',
        '--draftly-color-tooltip-fg': 'var(--colorNeutralForegroundInverted)',
        '--draftly-tint-1': 'var(--colorNeutralBackground2)',
        '--draftly-tint-2': 'var(--colorNeutralBackground3)',
        '--draftly-tint-5': 'var(--colorNeutralBackground4)',
        '--draftly-color-add': 'var(--colorStatusSuccessForeground1)',
        '--draftly-color-add-text': 'var(--colorStatusSuccessForeground1)',
        '--draftly-color-add-line': 'var(--colorStatusSuccessBackground1)',
        '--draftly-color-add-word': 'var(--colorStatusSuccessBackground2)',
        '--draftly-color-del': 'var(--colorStatusDangerForeground1)',
        '--draftly-color-del-text': 'var(--colorStatusDangerForeground1)',
        '--draftly-color-del-line': 'var(--colorStatusDangerBackground1)',
        '--draftly-color-del-word': 'var(--colorStatusDangerBackground2)',
        '--draftly-color-mark': 'var(--colorStatusWarningForeground1)',
        '--draftly-color-mark-line': 'var(--colorStatusWarningBackground1)',
        '--draftly-color-mark-word': 'var(--colorStatusWarningBackground2)',
        '--draftly-color-error-surface': 'var(--colorStatusDangerBackground1)',
      },
      '.cm-draftly-image-figure': {
        position: 'relative',
        display: 'block',
        maxWidth: '100%',
        width: 'fit-content',
        margin: '12px 0',
      },
      '.cm-draftly-image-inline': {
        display: 'inline-flex',
        maxWidth: '100%',
        alignItems: 'center',
        verticalAlign: 'middle',
      },
      '.cm-draftly-image-inline .cm-draftly-image': {
        display: 'inline-block',
        maxHeight: '1.25em',
        width: 'auto',
      },
      '.cm-draftly-image': {
        display: 'block',
        maxWidth: '100%',
        height: 'auto',
        borderRadius: 'var(--borderRadiusMedium)',
      },
      '.cm-draftly-image-error': {
        display: 'inline-block',
        padding: '4px 8px',
        borderRadius: 'var(--borderRadiusSmall)',
        color: 'var(--colorStatusDangerForeground1)',
        backgroundColor: 'var(--colorStatusDangerBackground1)',
      },
      '.cm-draftly-image-public-badge': {
        position: 'absolute',
        top: '4px',
        right: '4px',
        padding: '2px 6px',
        borderRadius: 'var(--borderRadiusSmall)',
        color: 'var(--colorNeutralForegroundOnBrand)',
        backgroundColor: 'var(--colorBrandBackground)',
        fontSize: '11px',
        lineHeight: '14px',
      },
      '.cm-draftly-link-styled': {
        position: 'relative',
        color: 'var(--colorBrandForegroundLink)',
        textDecoration: 'underline',
        textDecorationColor: 'var(--colorNeutralStroke1)',
      },
      '.cm-draftly-link-open': {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: '22px',
        minHeight: '22px',
        marginLeft: '4px',
        borderRadius: 'var(--borderRadiusSmall)',
        color: 'var(--colorBrandForeground1)',
        textDecoration: 'none',
      },
      '.cm-draftly-link-open:hover': { backgroundColor: 'var(--colorNeutralBackground3)' },
      '.cm-hexo-html-block-preview': {
        display: 'block',
        width: '100%',
        maxWidth: '100%',
        minWidth: 0,
        overflowX: 'auto',
        whiteSpace: 'normal',
        color: 'var(--colorNeutralForeground1)',
      },
      '.cm-hexo-mermaid': {
        display: 'block',
        width: 'fit-content',
        maxWidth: '100%',
        margin: '12px 0',
        padding: '10px',
        overflowX: 'auto',
        borderRadius: 'var(--borderRadiusMedium)',
        backgroundColor: 'var(--colorNeutralBackground3)',
        cursor: 'pointer',
        whiteSpace: 'normal',
      },
      '.cm-hexo-mermaid svg': { maxWidth: '100%', height: 'auto' },
      '.cm-hexo-mermaid--error': {
        color: 'var(--colorStatusDangerForeground1)',
        backgroundColor: 'var(--colorStatusDangerBackground1)',
        whiteSpace: 'pre-wrap',
      },
      '.cm-draftly-link-tooltip': {
        display: 'none',
        position: 'absolute',
        zIndex: '10',
        left: '0',
        bottom: 'calc(100% + 4px)',
        maxWidth: 'min(320px, 80vw)',
        padding: '4px 8px',
        borderRadius: 'var(--borderRadiusSmall)',
        color: 'var(--colorNeutralForegroundInverted)',
        backgroundColor: 'var(--colorNeutralBackgroundInverted)',
        fontSize: '12px',
        whiteSpace: 'normal',
        overflowWrap: 'anywhere',
      },
      '.cm-draftly-link-tooltip-visible': { display: 'block' },
      '.cm-hexo-notel': {
        display: 'block',
        maxWidth: '100%',
        boxSizing: 'border-box',
        margin: '12px 0',
        padding: '10px 14px',
        borderLeft: '4px solid var(--colorBrandStroke1)',
        borderRadius: 'var(--borderRadiusMedium)',
        backgroundColor: 'var(--colorNeutralBackground2)',
        color: 'var(--colorNeutralForeground1)',
        whiteSpace: 'normal',
      },
      '.cm-hexo-notel header': {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        marginBottom: '6px',
      },
      '.cm-hexo-notel__icon': { color: 'var(--colorBrandForeground1)' },
      '.cm-hexo-notel__body > :first-child': { marginTop: '0' },
      '.cm-hexo-notel__body > :last-child': { marginBottom: '0' },
      '.cm-hexo-notel--warning': { borderLeftColor: 'var(--colorPaletteYellowBorder2)', backgroundColor: 'var(--colorPaletteYellowBackground1)' },
      '.cm-hexo-notel--red, .cm-hexo-notel--danger': { borderLeftColor: 'var(--colorPaletteRedBorder2)', backgroundColor: 'var(--colorPaletteRedBackground1)' },
      '.cm-hexo-notel--green, .cm-hexo-notel--success': { borderLeftColor: 'var(--colorPaletteGreenBorder2)', backgroundColor: 'var(--colorPaletteGreenBackground1)' },
      '.cm-hexo-frontmatter': {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '6px',
        boxSizing: 'border-box',
        width: 'fit-content',
        maxWidth: '100%',
        margin: '0 0 16px',
        padding: '8px 10px',
        border: '1px solid var(--colorNeutralStroke2)',
        borderRadius: 'var(--borderRadiusMedium)',
        backgroundColor: 'var(--colorNeutralBackground2)',
        color: 'var(--colorNeutralForeground2)',
        fontSize: '12px',
        lineHeight: '18px',
        cursor: 'text',
      },
      '.cm-hexo-frontmatter__title': { color: 'var(--colorNeutralForeground1)', fontSize: '13px' },
      '.cm-hexo-frontmatter__date': { color: 'var(--colorNeutralForeground3)' },
      '.cm-hexo-frontmatter__tag': {
        padding: '1px 6px',
        borderRadius: 'var(--borderRadiusSmall)',
        backgroundColor: 'var(--colorBrandBackground2)',
        color: 'var(--colorBrandForeground2)',
      },
    },
    { dark },
  )
}

export type { Range }
