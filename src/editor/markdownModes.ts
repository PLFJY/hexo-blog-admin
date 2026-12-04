import { markdown } from '@codemirror/lang-markdown'
import { type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { draftly, ThemeEnum, type DecorationContext, type DraftlyPlugin } from 'draftly/editor'
import {
  CodePlugin,
  HeadingPlugin,
  HTMLPlugin,
  HRPlugin,
  ImagePlugin,
  InlinePlugin,
  LinkPlugin,
  ListPlugin,
  ParagraphPlugin,
  QuotePlugin,
  TablePlugin,
} from 'draftly/plugins'
import { resolveWidgetRange, safeUrl } from 'draftly/lib'
import type { ResolvedMarkdownResourceUrl } from '../lib/markdownResource'

export type MarkdownEditorMode = 'live' | 'source' | 'split' | 'preview'
export type MarkdownEditorTheme = 'light' | 'dark'
export type MarkdownResourceResolver = (src: string) => ResolvedMarkdownResourceUrl

type SafeResource = {
  url: string
  fallbackUrl?: string
  publicAsset: boolean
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

  constructor(
    url: string,
    fallbackUrl: string | undefined,
    alt: string,
    from: number,
    to: number,
    title?: string,
    publicAsset = false,
  ) {
    super()
    this.url = url
    this.fallbackUrl = fallbackUrl
    this.alt = alt
    this.from = from
    this.to = to
    this.title = title
    this.publicAsset = publicAsset
  }

  override eq(other: ResourceImageWidget): boolean {
    return other.url === this.url &&
      other.fallbackUrl === this.fallbackUrl &&
      other.alt === this.alt &&
      other.title === this.title &&
      other.publicAsset === this.publicAsset
  }

  toDOM(view: EditorView) {
    const figure = document.createElement('figure')
    figure.className = 'cm-draftly-image-figure'
    figure.setAttribute('role', 'figure')
    figure.setAttribute('aria-label', this.title || this.alt || 'Image')
    figure.style.cursor = 'pointer'
    figure.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      const range = resolveWidgetRange(view, figure, ['Image']) ?? { from: this.from, to: this.to }
      view.dispatch({ selection: { anchor: range.from, head: range.to }, scrollIntoView: true })
      view.focus()
    })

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
      error.textContent = `[Image not found: ${this.alt || this.url}]`
      figure.appendChild(error)
    }
    figure.appendChild(image)

    if (this.title) {
      const caption = document.createElement('figcaption')
      caption.textContent = this.title
      figure.appendChild(caption)
    }
    if (this.publicAsset) {
      const badge = document.createElement('span')
      badge.className = 'cm-draftly-image-public-badge'
      badge.textContent = 'PUBLIC'
      figure.appendChild(badge)
    }
    return figure
  }

  override ignoreEvent(event: Event): boolean {
    return event.type !== 'click'
  }
}

const imageDecorations = {
  block: Decoration.line({ class: 'cm-draftly-image-block' }),
  marker: Decoration.mark({ class: 'cm-draftly-image-marker' }),
  alt: Decoration.mark({ class: 'cm-draftly-image-alt' }),
  url: Decoration.mark({ class: 'cm-draftly-image-url' }),
  hidden: Decoration.mark({ class: 'cm-draftly-image-hidden' }),
}

function parseImage(markdown: string) {
  const match = markdown.match(/^!\[([^\]]*)\]\(([^"\s)]+)(?:\s+"([^"]*)")?\s*\)$/)
  if (!match) return null
  return { alt: match[1] ?? '', url: match[2] ?? '', title: match[3] }
}

class ResourceImagePlugin extends ImagePlugin {
  private readonly resolve: MarkdownResourceResolver

  constructor(resolve: MarkdownResourceResolver) {
    super()
    this.resolve = resolve
  }

  override buildDecorations(ctx: DecorationContext): void {
    const { view, decorations } = ctx
    ctx.iterateVisible({
      enter: (node) => {
        if (node.name !== 'Image') return
        const { from, to } = node
        const parsed = parseImage(view.state.sliceDoc(from, to))
        if (!parsed) return
        const resource = resolveSafeResource(parsed.url, this.resolve, true)
        // Leave unsupported or unsafe URLs as editable Markdown source.
        if (!resource) return

        decorations.push(imageDecorations.block.range(from))
        decorations.push(
          Decoration.widget({
            widget: new ResourceImageWidget(
              resource.url,
              resource.fallbackUrl,
              parsed.alt,
              from,
              to,
              parsed.title,
              resource.publicAsset,
            ),
            side: 1,
          }).range(to),
        )

        if (ctx.selectionOverlapsRange(from, to)) {
          const syntaxNode = node.node
          for (let child = syntaxNode.firstChild; child; child = child.nextSibling) {
            if (child.name === 'URL') decorations.push(imageDecorations.url.range(child.from, child.to))
          }
          const content = view.state.sliceDoc(from, to)
          if (content.startsWith('![')) decorations.push(imageDecorations.marker.range(from, from + 2))
          const altEnd = content.indexOf('](')
          if (altEnd !== -1) {
            if (altEnd > 2) decorations.push(imageDecorations.alt.range(from + 2, from + altEnd))
            decorations.push(imageDecorations.marker.range(from + altEnd, from + altEnd + 2))
            decorations.push(imageDecorations.marker.range(to - 1, to))
          }
        } else {
          decorations.push(imageDecorations.hidden.range(from, to))
        }
      },
    })
  }
}

class ResourceLinkWidget extends WidgetType {
  readonly text: string
  readonly url: string
  readonly from: number
  readonly to: number
  readonly title: string | undefined

  constructor(
    text: string,
    url: string,
    from: number,
    to: number,
    title?: string,
  ) {
    super()
    this.text = text
    this.url = url
    this.from = from
    this.to = to
    this.title = title
  }

  override eq(other: ResourceLinkWidget): boolean {
    return other.text === this.text && other.url === this.url && other.title === this.title
  }

  toDOM(view: EditorView) {
    const span = document.createElement('span')
    span.className = 'cm-draftly-link-styled'
    span.textContent = this.text
    span.style.cursor = 'pointer'
    span.title = this.title ? `${this.title} — ${this.url} — Ctrl+Click to open` : `${this.url} — Ctrl+Click to open`
    span.setAttribute('aria-label', `${this.text}, link to ${this.url}`)

    const tooltip = document.createElement('span')
    tooltip.className = 'cm-draftly-link-tooltip'
    tooltip.textContent = this.url
    span.appendChild(tooltip)
    span.addEventListener('mouseenter', () => tooltip.classList.add('cm-draftly-link-tooltip-visible'))
    span.addEventListener('mouseleave', () => tooltip.classList.remove('cm-draftly-link-tooltip-visible'))
    span.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.ctrlKey || event.metaKey) {
        if (this.url) window.open(this.url, '_blank', 'noopener,noreferrer')
        return
      }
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

function parseLink(markdown: string) {
  const match = markdown.match(/^\[([^\]]*)\]\(([^"\s)]+)(?:\s+"([^"]*)")?\s*\)$/)
  if (!match) return null
  return { text: match[1] ?? '', url: match[2] ?? '', title: match[3] }
}

class ResourceLinkPlugin extends LinkPlugin {
  private readonly resolve: MarkdownResourceResolver

  constructor(resolve: MarkdownResourceResolver) {
    super()
    this.resolve = resolve
  }

  override buildDecorations(ctx: DecorationContext): void {
    const { view, decorations } = ctx
    ctx.iterateVisible({
      enter: (node) => {
        if (node.name !== 'Link') return
        const { from, to } = node
        const parsed = parseLink(view.state.sliceDoc(from, to))
        if (!parsed) return
        const resource = resolveSafeResource(parsed.url, this.resolve, false)
        if (!resource) return

        if (ctx.selectionOverlapsRange(from, to)) {
          const content = view.state.sliceDoc(from, to)
          const marker = content.indexOf('](')
          if (marker === -1) return
          decorations.push(linkDecorations.marker.range(from, from + 1))
          if (marker > 1) decorations.push(linkDecorations.text.range(from + 1, from + marker))
          decorations.push(linkDecorations.marker.range(from + marker, from + marker + 2))
          const urlNode = node.node.getChild('URL')
          if (urlNode) decorations.push(linkDecorations.url.range(urlNode.from, urlNode.to))
          decorations.push(linkDecorations.marker.range(to - 1, to))
          return
        }

        decorations.push(linkDecorations.hidden.range(from, to))
        decorations.push(
          Decoration.replace({
            widget: new ResourceLinkWidget(parsed.text, resource.url, from, to, parsed.title),
          }).range(from, to),
        )
      },
    })
  }
}

/**
 * Return a fresh, editor-owned plugin set. TablePlugin's stock lifecycle performs
 * initial and post-edit document normalization, so this adapter keeps its parser,
 * decorations and explicit table commands while disabling those background writes.
 */
export function createDraftlyPlugins(
  resolve: MarkdownResourceResolver,
  extensionPlugins: DraftlyPlugin[] = [],
): DraftlyPlugin[] {
  return [
    new ParagraphPlugin(),
    new HeadingPlugin(),
    new InlinePlugin(),
    new ResourceLinkPlugin(resolve),
    new ListPlugin(),
    new PassiveTablePlugin(),
    new HTMLPlugin(),
    new ResourceImagePlugin(resolve),
    new CodePlugin(),
    new QuotePlugin(),
    new HRPlugin(),
    ...extensionPlugins,
  ]
}

class PassiveTablePlugin extends TablePlugin {
  override onViewReady(): void {}

  override onViewUpdate(): void {}
}

export function createMarkdownModeExtensions(
  mode: MarkdownEditorMode,
  theme: MarkdownEditorTheme,
  plugins: DraftlyPlugin[],
): Extension {
  if (mode !== 'live') return [markdown(), EditorView.lineWrapping]
  return draftly({
    theme: theme === 'dark' ? ThemeEnum.DARK : ThemeEnum.LIGHT,
    baseStyles: true,
    plugins,
    defaultKeybindings: false,
    history: false,
    indentWithTab: false,
    highlightActiveLine: false,
    lineWrapping: true,
    onPluginError: (plugin, error) => console.error(`Draftly ${plugin} plugin failed`, error),
  })
}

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
    },
    { dark },
  )
}

export type { Range }
