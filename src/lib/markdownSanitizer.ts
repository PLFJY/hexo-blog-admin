import DOMPurify from 'dompurify'

const allowedMarkdownUri = /^(?:(?:https?|mailto|tel):[^\s]*|data:image\/(?:avif|gif|jpeg|png|webp);base64,[a-z0-9+/]+=*|(?!(?:[a-z][a-z\d+.-]*):)[^\s]*)$/i

export function isSafeMarkdownLinkUrl(value: string) {
  return /^(?:(?:https?|mailto|tel):[^\s]*|(?!(?:[a-z][a-z\d+.-]*):)[^\s]*)$/i.test(value.trim())
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function markdownUriPattern(trustedBlobUrls: ReadonlySet<string>) {
  const trustedBlobAlternatives = [...trustedBlobUrls]
    .filter((url) => /^blob:/i.test(url))
    .map(escapeRegExp)
  if (trustedBlobAlternatives.length === 0) return allowedMarkdownUri
  return new RegExp(`^(?:${allowedMarkdownUri.source.slice(4, -2)}|${trustedBlobAlternatives.join('|')})$`, 'i')
}

export function sanitizeMarkdownHtml(html: string, trustedBlobUrls: ReadonlySet<string> = new Set()) {
  return DOMPurify.sanitize(html, {
    ALLOWED_URI_REGEXP: markdownUriPattern(trustedBlobUrls),
    ADD_ATTR: ['target', 'rel', 'data-source-line', 'data-source-end-line', 'data-image-preview', 'data-public-url-fallback', 'data-mermaid-status', 'data-mermaid-source', 'role', 'tabindex'],
  })
}

export function sanitizeMermaidSvg(svg: string) {
  return DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ALLOWED_URI_REGEXP: allowedMarkdownUri,
    ADD_ATTR: ['dominant-baseline', 'text-anchor', 'vector-effect', 'marker-end', 'marker-start', 'marker-mid'],
  })
}
