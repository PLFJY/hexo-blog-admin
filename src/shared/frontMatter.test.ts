import { describe, expect, it } from 'vitest'
import { ensureFrontMatterDate, extractFrontMatterTitle, matchesMarkdownAfterDateNormalization, readFrontMatterBoolean, setFrontMatterBoolean, stripFrontMatter } from './frontMatter'

describe('front matter helpers', () => {
  it('preserves CRLF and body bytes when stripping valid front matter', () => {
    const markdown = '---\r\ntitle: Example\r\ntags: [one, two]\r\n---\r\n\r\nBody\r\n'
    expect(extractFrontMatterTitle(markdown)).toBe('Example')
    expect(stripFrontMatter(markdown)).toBe('Body\r\n')
  })

  it('keeps comments and unrelated YAML when changing one scalar', () => {
    const markdown = '---\ntitle: Example # keep this\npublished: false # workflow\nunknown:\n  nested: value\n---\n\nBody'
    const updated = setFrontMatterBoolean(markdown, 'published', true)
    expect(updated).toContain('published: true # workflow')
    expect(updated).toContain('title: Example # keep this')
    expect(updated).toContain('  nested: value')
    expect(readFrontMatterBoolean(updated, 'published')).toBe(true)
  })

  it('leaves malformed YAML visible and unchanged', () => {
    const markdown = '---\ntitle: [broken\n---\n\nBody'
    expect(stripFrontMatter(markdown)).toBe(markdown)
    expect(setFrontMatterBoolean(markdown, 'published', true)).toBe(markdown)
    expect(ensureFrontMatterDate(markdown, '2026-12-04T00:00:00.000Z')).toBe(markdown)
  })

  it('adds date metadata with the existing line ending convention', () => {
    expect(ensureFrontMatterDate('Body\r\n', '2026-12-04T00:00:00.000Z'))
      .toBe('---\r\ndate: 2026-12-04T00:00:00.000Z\r\n---\r\n\r\nBody\r\n')
  })

  it('recognizes only the server-added date when reconciling an unknown create result', () => {
    const source = '---\ntitle: Example # keep this\ntags: [one, two]\n---\n\nBody\n'
    const saved = ensureFrontMatterDate(source, '2026-12-04T00:00:00.000Z')

    expect(matchesMarkdownAfterDateNormalization(source, saved)).toBe(true)
    expect(matchesMarkdownAfterDateNormalization(`${source}new local edit`, saved)).toBe(false)
    expect(matchesMarkdownAfterDateNormalization(source, saved.replace('title: Example', 'title: Another'))).toBe(false)
  })
})
