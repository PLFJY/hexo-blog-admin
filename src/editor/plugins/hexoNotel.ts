import { DecorationPlugin } from 'draftly/editor'
import { StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { Decoration, EditorView, type DecorationSet, WidgetType } from '@codemirror/view'
import type { BlockParser, MarkdownConfig } from '@lezer/markdown'
import MarkdownIt from 'markdown-it'
import { safeUrl } from 'draftly/lib'
import { sanitizeMarkdownHtml } from '../../lib/markdownSanitizer'
import type { ResolvedMarkdownResourceUrl } from '../../lib/markdownResource'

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

type ResolvedUrl = { url: string; resolved?: boolean; trustedLocalUrl?: boolean }
type ResourceResolver = (src: string) => ResolvedMarkdownResourceUrl

function resolveUrl(src: string, resolve: ResourceResolver, image: boolean): ResolvedUrl | null {
  const result = resolve(src)
  const value = typeof result === 'string' ? { url: result } : result
  if (!value.url) return null
  const trustedBlob = value.trustedLocalUrl === true && value.url.startsWith('blob:')
  const supported = value.resolved === true || /^(?:https?:)?\/\//i.test(value.url) || /^(?:mailto|tel):/i.test(value.url) || (image && /^data:image\/(?:avif|gif|jpeg|png|webp);base64,/i.test(value.url))
  const url = trustedBlob ? value.url : supported ? safeUrl(value.url, { allowDataImages: image }) : ''
  return url ? { url, resolved: value.resolved } : null
}

class HexoNotelWidget extends WidgetType {
  readonly html: string
  readonly title: string
  readonly color: string

  constructor(html: string, title: string, color: string) {
    super()
    this.html = html
    this.title = title
    this.color = color
  }

  override eq(other: HexoNotelWidget) {
    return other.html === this.html && other.title === this.title && other.color === this.color
  }

  toDOM() {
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
    body.innerHTML = this.html
    aside.appendChild(header)
    aside.appendChild(body)
    return aside
  }
}

export class HexoNotelPlugin extends DecorationPlugin {
  readonly name = 'hexo-notel'
  readonly version = '1.0.0'
  readonly requiredNodes = ['HexoNotel'] as const
  private readonly resolveResource: ResourceResolver
  private readonly markdown: MarkdownIt
  private readonly decorationField: StateField<NotelFieldValue>
  private readonly refreshEffect = StateEffect.define<void>()

  constructor(resolveResource: ResourceResolver) {
    super()
    this.resolveResource = resolveResource
    this.markdown = new MarkdownIt({ html: false, linkify: false })
    const imageRule = this.markdown.renderer.rules.image
    this.markdown.renderer.rules.image = (tokens, index, options, env, self) => {
      const token = tokens[index]!
      const src = token.attrGet('src')
      const resource = src ? resolveUrl(src, this.resolveResource, true) : null
      if (!resource) return this.markdown.utils.escapeHtml(token.content || token.attrGet('alt') || '')
      token.attrSet('src', resource.url)
      return imageRule ? imageRule(tokens, index, options, env, self) : self.renderToken(tokens, index, options)
    }
    const linkRule = this.markdown.renderer.rules.link_open
    this.markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
      const token = tokens[index]!
      const href = token.attrGet('href')
      const resource = href ? resolveUrl(href, this.resolveResource, false) : null
      if (resource) {
        token.attrSet('href', resource.url)
        token.attrSet('target', '_blank')
        token.attrSet('rel', 'noopener noreferrer')
      } else {
        token.attrSet('href', '')
      }
      return linkRule ? linkRule(tokens, index, options, env, self) : self.renderToken(tokens, index, options)
    }
    this.decorationField = StateField.define<NotelFieldValue>({
      create: (state) => this.computeDecorations(state),
      update: (value, transaction) => {
        if (transaction.docChanged || transaction.effects.some((effect) => effect.is(this.refreshEffect))) {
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
        const html = sanitizeMarkdownHtml(this.markdown.render(lines.slice(1, -1).join('\n')))
        blocks.push({ from: node.from, to: node.to, title, color, html })
      },
    })
    const ranges = blocks.map(({ from, to }) => ({ from, to }))
    const decorations = blocks.flatMap((block, index) => this.activeRangeIndexes([ranges[index]!], state.selection.ranges)
      ? []
      : [Decoration.replace({ widget: new HexoNotelWidget(block.html, block.title, block.color), block: true }).range(block.from, block.to)])
    return { decorations: Decoration.set(decorations, true), ranges }
  }
}
