import DOMPurify from 'dompurify'

const allowedMarkdownUri = /^(?:(?:https?|mailto|tel|blob):[^\s]*|data:image\/(?:avif|gif|jpeg|png|webp);base64,[a-z0-9+/]+=*|(?!(?:[a-z][a-z\d+.-]*):)[^\s]*)$/i

export function sanitizeMarkdownHtml(html: string) {
  return DOMPurify.sanitize(html, {
    ALLOWED_URI_REGEXP: allowedMarkdownUri,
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
