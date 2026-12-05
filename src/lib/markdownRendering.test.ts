// @vitest-environment jsdom

import MarkdownIt from 'markdown-it'
import { describe, expect, it } from 'vitest'
import { isSafeMarkdownLinkUrl, sanitizeMarkdownHtml, sanitizeMermaidSvg } from './markdownSanitizer'
import { createMarkdownRenderer } from './markdownRenderer'
import { hexoNotelPlugin } from '../shared/hexoMarkdown'

describe('Markdown rendering safety and Hexo tags', () => {
  it('accepts relative and safe web links while rejecting executable protocols', () => {
    expect(isSafeMarkdownLinkUrl('../guide/')).toBe(true)
    expect(isSafeMarkdownLinkUrl('https://example.com/a')).toBe(true)
    expect(isSafeMarkdownLinkUrl('mailto:editor@example.com')).toBe(true)
    expect(isSafeMarkdownLinkUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeMarkdownLinkUrl('data:text/html,unsafe')).toBe(false)
  })

  it('removes executable HTML and unsafe URLs while retaining safe links and images', () => {
    const html = sanitizeMarkdownHtml('<script>alert(1)</script><img src="x" onerror="alert(2)"><a href="javascript:alert(3)">bad</a><a href="https://example.com">safe</a>')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('https://example.com')
  })

  it('allows only app-resolved local blob URLs through Markdown HTML sanitization', () => {
    const localBlob = 'blob:https://admin.example/1234'
    const untrusted = sanitizeMarkdownHtml(`<img src="${localBlob}"><img src="blob:https://admin.example/attacker">`)
    expect(untrusted).not.toContain(localBlob)
    expect(untrusted).not.toContain('blob:https://admin.example/attacker')

    const trusted = sanitizeMarkdownHtml(`<img src="${localBlob}">`, new Set([localBlob]))
    expect(trusted).toContain(localBlob)
  })

  it('passes app-resolved object URLs through the complete preview renderer', () => {
    const localBlob = 'blob:https://admin.example/asset-1'
    const md = createMarkdownRenderer(() => ({ url: localBlob, resolved: true, trustedLocalUrl: true }), {
      publicAsset: 'Public asset',
      mermaidRendering: 'Rendering diagram',
    })
    const trustedBlobUrls = new Set<string>()
    const rendered = md.render('![Local asset](images/local.png)', { trustedBlobUrls })
    const sanitized = sanitizeMarkdownHtml(rendered, trustedBlobUrls)

    expect(trustedBlobUrls).toContain(localBlob)
    expect(sanitized).toContain(`src="${localBlob}"`)
  })

  it('sanitizes Mermaid SVG without dropping safe SVG structure', () => {
    const svg = sanitizeMermaidSvg('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><path d="M0 0" onclick="alert(2)"/></svg>')
    expect(svg).toContain('<svg')
    expect(svg).toContain('<path')
    expect(svg).not.toContain('<script')
    expect(svg).not.toContain('onclick')
  })

  it('renders the supported notel tag and leaves unknown Hexo tags as text', () => {
    const md = new MarkdownIt({ html: false }).use(hexoNotelPlugin)
    const html = md.render('{% notel blue fa-circle-info Heads up %}\n\n**Keep this.**\n\n{% endnotel %}\n\n{% unknown raw %}')
    expect(html).toContain('class="hba-hexo-notel hba-hexo-notel--blue"')
    expect(html).toContain('<strong>Heads up</strong>')
    expect(html).toContain('<strong>Keep this.</strong>')
    expect(html).toContain('{% unknown raw %}')
  })

  it('keeps existing extended Markdown-it syntax available in complete preview', () => {
    const md = createMarkdownRenderer(undefined, { publicAsset: 'Public asset', mermaidRendering: 'Rendering diagram' })
    const html = md.render([
      '*[HTML]: Hyper Text Markup Language',
      '',
      'HTML abbreviation.',
      '',
      'Term',
      ': Definition',
      '',
      'Footnote reference[^1].',
      '',
      '[^1]: Footnote text.',
      '',
      '==marked==, H~2~O, and X^2^.',
    ].join('\n'))

    expect(html).toContain('<abbr title="Hyper Text Markup Language">HTML</abbr>')
    expect(html).toContain('<dl ')
    expect(html).toContain('<sup class="footnote-ref">')
    expect(html).toContain('<mark>marked</mark>')
    expect(html).toContain('<sub>2</sub>')
    expect(html).toContain('<sup>2</sup>')
  })
})
