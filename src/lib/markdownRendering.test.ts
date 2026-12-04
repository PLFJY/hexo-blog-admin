// @vitest-environment jsdom

import MarkdownIt from 'markdown-it'
import { describe, expect, it } from 'vitest'
import { sanitizeMarkdownHtml, sanitizeMermaidSvg } from './markdownSanitizer'
import { hexoNotelPlugin } from '../shared/hexoMarkdown'

describe('Markdown rendering safety and Hexo tags', () => {
  it('removes executable HTML and unsafe URLs while retaining safe links and images', () => {
    const html = sanitizeMarkdownHtml('<script>alert(1)</script><img src="x" onerror="alert(2)"><a href="javascript:alert(3)">bad</a><a href="https://example.com">safe</a>')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('https://example.com')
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
})
