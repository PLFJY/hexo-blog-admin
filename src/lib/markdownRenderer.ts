import MarkdownIt from 'markdown-it'
import markdownItAbbr from 'markdown-it-abbr'
import markdownItDeflist from 'markdown-it-deflist'
import markdownItFootnote from 'markdown-it-footnote'
import markdownItKatex from 'markdown-it-katex'
import markdownItMark from 'markdown-it-mark'
import markdownItSub from 'markdown-it-sub'
import markdownItSup from 'markdown-it-sup'
import type { ResolvedMarkdownResourceUrl } from './markdownResource'
import { hexoNotelPlugin } from '../shared/hexoMarkdown'

export type MarkdownRendererLabels = { publicAsset: string; mermaidRendering: string }

export const escapeHtml = (value: string) => MarkdownIt().utils.escapeHtml(value)

const renderTokenAttrs = (attrs: [string, string][]) =>
  attrs.map(([name, value]) => ` ${escapeHtml(name)}="${escapeHtml(value)}"`).join('')

const normalizeResolvedResourceUrl = (resolved: ResolvedMarkdownResourceUrl | undefined, fallback: string): { url: string; publicAsset: boolean; fallbackUrl?: string; trustedLocalUrl?: boolean } => {
  if (!resolved) return { url: fallback, publicAsset: false }
  return typeof resolved === 'string'
    ? { url: resolved, publicAsset: false, fallbackUrl: undefined }
    : { ...resolved, url: resolved.url, publicAsset: Boolean(resolved.publicAsset), fallbackUrl: resolved.fallbackUrl }
}

export function createMarkdownRenderer(
  resolveResourceUrl: ((src: string) => ResolvedMarkdownResourceUrl) | undefined,
  labels: MarkdownRendererLabels,
  options: { html?: boolean } = {},
) {
  const md = new MarkdownIt({
    html: options.html ?? true,
    linkify: true,
    typographer: false,
    breaks: false,
  })
    .use(markdownItAbbr)
    .use(markdownItDeflist)
    .use(markdownItFootnote)
    .use(markdownItKatex)
    .use(markdownItMark)
    .use(markdownItSub)
    .use(markdownItSup)
    .use(hexoNotelPlugin)

  const defaultImageRenderer = md.renderer.rules.image
  md.renderer.rules.image = (tokens, index, options, env, self) => {
    const token = tokens[index]
    const src = token.attrGet('src')
    let publicAsset = false
    if (src) {
      const resource = resolveResourceUrl?.(src)
      const resolved = normalizeResolvedResourceUrl(resource, src)
      token.attrSet('src', resolved.url)
      if (resolved.fallbackUrl && resolved.fallbackUrl !== resolved.url) token.attrSet('data-public-url-fallback', resolved.fallbackUrl)
      if (typeof resource === 'object' && resource.trustedLocalUrl && resolved.url.startsWith('blob:')) {
        const trustedBlobUrls = (env as { trustedBlobUrls?: Set<string> }).trustedBlobUrls
        trustedBlobUrls?.add(resolved.url)
      }
      publicAsset = resolved.publicAsset
    }
    token.attrSet('data-image-preview', 'true')
    token.attrSet('role', 'button')
    token.attrSet('tabindex', '0')
    const imageHtml = defaultImageRenderer ? defaultImageRenderer(tokens, index, options, env, self) : self.renderToken(tokens, index, options)
    return publicAsset
      ? `<span class="hba-public-url-image">${imageHtml}<span class="hba-public-url-image__badge">${escapeHtml(labels.publicAsset)}</span></span>`
      : imageHtml
  }

  const defaultFenceRenderer = md.renderer.rules.fence
  md.renderer.rules.fence = (tokens, index, options, env, self) => {
    const token = tokens[index]
    const language = token.info.trim().split(/\s+/)[0]?.toLowerCase()
    if (language !== 'mermaid') {
      return defaultFenceRenderer ? defaultFenceRenderer(tokens, index, options, env, self) : self.renderToken(tokens, index, options)
    }

    token.attrJoin('class', 'hba-mermaid')
    token.attrSet('data-mermaid-status', 'pending')
    token.attrSet('data-mermaid-source', token.content)
    const attrs = renderTokenAttrs(token.attrs ?? [])
    return `<div${attrs}><pre class="hba-mermaid__source" hidden>${escapeHtml(token.content)}</pre><div class="hba-mermaid__placeholder">${escapeHtml(labels.mermaidRendering)}</div></div>`
  }

  const defaultLinkOpenRenderer = md.renderer.rules.link_open
  md.renderer.rules.link_open = (tokens, index, options, env, self) => {
    const token = tokens[index]
    const href = token.attrGet('href')
    if (href) token.attrSet('href', normalizeResolvedResourceUrl(resolveResourceUrl?.(href), href).url)
    token.attrSet('target', '_blank')
    token.attrSet('rel', 'noreferrer')
    return defaultLinkOpenRenderer ? defaultLinkOpenRenderer(tokens, index, options, env, self) : self.renderToken(tokens, index, options)
  }

  md.core.ruler.push('source_line_attrs', (state) => {
    const lineForRenderedLine = state.env.lineForRenderedLine as ((line: number) => number) | undefined
    for (const token of state.tokens) {
      if (!token.map || token.nesting === -1) continue
      const startLine = lineForRenderedLine?.(token.map[0] + 1) ?? token.map[0] + 1
      const endLine = lineForRenderedLine?.(token.map[1]) ?? token.map[1]
      token.attrSet('data-source-line', String(startLine))
      token.attrSet('data-source-end-line', String(Math.max(startLine, endLine)))
    }
  })

  return md
}
