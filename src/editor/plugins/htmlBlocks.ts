import { syntaxTree } from '@codemirror/language'
import { StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { HTMLPlugin } from 'draftly/plugins'
import type { DecorationContext } from 'draftly/editor'
import { sanitizeMarkdownHtml } from '../../lib/markdownSanitizer'
import { resolveHtmlImageTags } from '../../lib/markdownRenderer'
import type { ResolvedMarkdownResourceUrl } from '../../lib/markdownResource'
import { observeWidgetSize } from './widgetMeasure'
import { refreshMarkdownBlockDecorations } from './markdownParseRefresh'

type HTMLBlockRange = {
  from: number
  to: number
  html: string
  lineCount: number
}

type HTMLBlockFieldValue = {
  blocks: HTMLBlockRange[]
  active: string
  decorations: DecorationSet
}

const widgetCleanups = new WeakMap<HTMLElement, () => void>()

class HTMLBlockWidget extends WidgetType {
  readonly html: string
  readonly lineCount: number
  readonly resolveResource: (src: string) => ResolvedMarkdownResourceUrl

  constructor(html: string, lineCount: number, resolveResource: (src: string) => ResolvedMarkdownResourceUrl) {
    super()
    this.html = html
    this.lineCount = lineCount
    this.resolveResource = resolveResource
  }

  override eq(other: HTMLBlockWidget) {
    return other.html === this.html && other.lineCount === this.lineCount && other.resolveResource === this.resolveResource
  }

  override get estimatedHeight() {
    return Math.max(200, Math.min(520, this.lineCount * 20))
  }

  override toDOM(view: EditorView) {
    const host = document.createElement('div')
    host.className = 'cm-hexo-html-block-preview'
    const trustedBlobUrls = new Set<string>()
    const html = resolveHtmlImageTags(this.html, this.resolveResource, trustedBlobUrls)
    host.innerHTML = sanitizeMarkdownHtml(html, trustedBlobUrls)
    host.addEventListener('error', (event) => {
      const image = event.target
      if (!(image instanceof HTMLImageElement)) return
      const fallbackUrl = image.dataset.publicUrlFallback
      if (!fallbackUrl) return
      delete image.dataset.publicUrlFallback
      image.src = fallbackUrl
    }, true)

    widgetCleanups.set(host, observeWidgetSize(view, host))
    return host
  }

  override destroy(dom: HTMLElement) {
    widgetCleanups.get(dom)?.()
    widgetCleanups.delete(dom)
  }

  override ignoreEvent() {
    return false
  }
}

class InlineHTMLImageWidget extends WidgetType {
  readonly html: string
  readonly resolveResource: (src: string) => ResolvedMarkdownResourceUrl

  constructor(html: string, resolveResource: (src: string) => ResolvedMarkdownResourceUrl) {
    super()
    this.html = html
    this.resolveResource = resolveResource
  }

  override eq(other: InlineHTMLImageWidget) {
    return other.html === this.html && other.resolveResource === this.resolveResource
  }

  override toDOM() {
    const host = document.createElement('span')
    host.className = 'cm-draftly-inline-html-preview'
    const trustedBlobUrls = new Set<string>()
    const html = resolveHtmlImageTags(this.html, this.resolveResource, trustedBlobUrls)
    host.innerHTML = sanitizeMarkdownHtml(html, trustedBlobUrls)
    const image = host.querySelector('img')
    image?.addEventListener('error', () => {
      const fallbackUrl = image.dataset.publicUrlFallback
      if (!fallbackUrl) return
      delete image.dataset.publicUrlFallback
      image.src = fallbackUrl
    })
    return host
  }

  override ignoreEvent() {
    return false
  }
}

function readHTMLBlocks(state: Parameters<typeof syntaxTree>[0]): HTMLBlockRange[] {
  const tree = syntaxTree(state)
  const blocks: HTMLBlockRange[] = []
  tree.iterate({
    enter(node) {
      if (node.name !== 'HTMLBlock' || node.to <= node.from) return
      const firstLine = state.doc.lineAt(node.from)
      const lastLine = state.doc.lineAt(Math.max(node.from, node.to - 1))
      const from = firstLine.from
      const to = node.to > lastLine.to ? node.to : lastLine.to
      if (to <= from) return
      blocks.push({
        from,
        to,
        html: state.sliceDoc(node.from, node.to),
        lineCount: lastLine.number - firstLine.number + 1,
      })
    },
  })
  return blocks
}

function selectionTouchesBlock(state: Parameters<typeof syntaxTree>[0], block: HTMLBlockRange) {
  return state.selection.ranges.some((range) => range.empty
    ? range.head >= block.from && range.head <= block.to
    : range.from < block.to && range.to > block.from)
}

function activeBlockKey(state: Parameters<typeof syntaxTree>[0], blocks: HTMLBlockRange[]) {
  return blocks.filter((block) => selectionTouchesBlock(state, block)).map((block) => `${block.from}:${block.to}`).join(',')
}

function buildHTMLBlockField(
  state: Parameters<typeof syntaxTree>[0],
  blocks: HTMLBlockRange[],
  resolveResource: (src: string) => ResolvedMarkdownResourceUrl,
): HTMLBlockFieldValue {
  const active = activeBlockKey(state, blocks)
  const activeRanges = new Set(active ? active.split(',') : [])
  const decorations = Decoration.set(
    blocks.flatMap((block) => activeRanges.has(`${block.from}:${block.to}`)
      ? []
      : [Decoration.replace({ widget: new HTMLBlockWidget(block.html, block.lineCount, resolveResource), block: true }).range(block.from, block.to)]),
    true,
  )
  return { blocks, active, decorations }
}

function createHTMLBlockDecorationField(resolveResource: (src: string) => ResolvedMarkdownResourceUrl) {
  return StateField.define<HTMLBlockFieldValue>({
    create(state) {
      return buildHTMLBlockField(state, readHTMLBlocks(state), resolveResource)
    },
    update(value, transaction) {
      const selectionChanged = !transaction.startState.selection.eq(transaction.state.selection)
      const parserRefresh = transaction.effects.some((effect) => effect.is(refreshMarkdownBlockDecorations))
      if (!transaction.docChanged && !selectionChanged && !parserRefresh) return value
      const blocks = transaction.docChanged || parserRefresh ? readHTMLBlocks(transaction.state) : value.blocks
      const active = activeBlockKey(transaction.state, blocks)
      if (!transaction.docChanged && !parserRefresh && active === value.active) return value
      return buildHTMLBlockField(transaction.state, blocks, resolveResource)
    },
    provide(field) {
      return EditorView.decorations.from(field, (value) => value.decorations)
    },
  })
}

/**
 * Keep Draftly's sanitized inline HTML behavior while leaving HTMLBlock geometry to
 * CodeMirror's direct StateField decoration provider.
 */
export class InlineHTMLPlugin extends HTMLPlugin {
  readonly htmlBlockDecorationField: ReturnType<typeof createHTMLBlockDecorationField>
  private readonly resolveResource: (src: string) => ResolvedMarkdownResourceUrl

  constructor(resolveResource: (src: string) => ResolvedMarkdownResourceUrl) {
    super()
    this.resolveResource = resolveResource
    this.htmlBlockDecorationField = createHTMLBlockDecorationField(resolveResource)
  }

  override getExtensions(): Extension[] {
    return [...super.getExtensions(), this.htmlBlockDecorationField]
  }

  override buildDecorations(context: DecorationContext) {
    const imageTags: { from: number; to: number; html: string }[] = []
    const inlineContext = Object.create(context) as DecorationContext
    Object.defineProperty(inlineContext, 'iterateVisible', {
      value: (spec: Parameters<DecorationContext['iterateVisible']>[0]) => context.iterateVisible({
        ...spec,
        enter(node) {
          if (node.name === 'HTMLBlock') return false
          if (node.name === 'HTMLTag') {
            const html = context.view.state.sliceDoc(node.from, node.to)
            if (/^<\s*img\b/i.test(html)) {
              imageTags.push({ from: node.from, to: node.to, html })
              return false
            }
          }
          return spec.enter(node)
        },
      }),
    })
    super.buildDecorations(inlineContext)
    for (const image of imageTags) {
      if (context.cursorInRange(image.from, image.to)) {
        context.decorations.push(Decoration.mark({ class: 'cm-draftly-html-tag' }).range(image.from, image.to))
      } else {
        context.decorations.push(Decoration.replace({
          widget: new InlineHTMLImageWidget(image.html, this.resolveResource),
        }).range(image.from, image.to))
      }
    }
  }
}
