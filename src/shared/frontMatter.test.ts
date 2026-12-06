import { describe, expect, it } from 'vitest'
import { ensureFrontMatterDate, extractFrontMatterTitle, matchesMarkdownAfterDateNormalization, readFrontMatterBoolean, readFrontMatterProperties, setFrontMatterBoolean, setFrontMatterProperty, stripFrontMatter } from './frontMatter'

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

  it('reads properties without changing the Markdown and reports invalid YAML safely', () => {
    const source = '---\ntitle: "Example" # title note\ndate: 2026-10-05 10:20:30 +08:00\ntags: [one, two]\ncategories: [[parent, child]]\n---\n\nBody'
    const properties = readFrontMatterProperties(source)
    expect(properties).toMatchObject({ status: 'valid', title: 'Example', tags: ['one', 'two'], categoriesEditable: false })
    expect(properties.date).toBe('2026-10-05 10:20:30 +08:00')
    expect(source).toContain('date: 2026-10-05 10:20:30 +08:00')
    expect(readFrontMatterProperties('---\ntitle: [broken\n---\nBody').status).toBe('invalid')
    expect(readFrontMatterProperties('Body').status).toBe('missing')
    expect(readFrontMatterProperties('---\n---\nBody').status).toBe('valid')
  })

  it('changes one property without rewriting comments, dates, unknown keys, or the body', () => {
    const source = '---\r\ntitle: "Example" # title note\r\ndate: 2026-10-05 10:20:30 +08:00\r\ncustom: |\r\n  keep this block\r\n---\r\n\r\nBody\r\n'
    const updated = setFrontMatterProperty(source, 'title', 'A new title')
    expect(updated).toBe('---\r\ntitle: "A new title" # title note\r\ndate: 2026-10-05 10:20:30 +08:00\r\ncustom: |\r\n  keep this block\r\n---\r\n\r\nBody\r\n')
  })

  it('keeps flow and block sequence styles for simple tag edits', () => {
    const flow = '---\ntags: [one, "two words"]\n---\nBody'
    expect(setFrontMatterProperty(flow, 'tags', ['one', 'three'])).toBe('---\ntags: [one, "three"]\n---\nBody')

    const block = '---\ntags:\n  - one\n  - "two words"\ncustom: value\n---\nBody'
    expect(setFrontMatterProperty(block, 'tags', ['one', 'three'])).toBe('---\ntags:\n  - one\n  - "three"\ncustom: value\n---\nBody')
  })

  it('keeps a user-entered timestamp and timezone exactly as typed', () => {
    const source = '---\ndate: 2026-10-05 10:20:30 +08:00\n---\nBody'
    const edited = setFrontMatterProperty(source, 'date', '2026-10-05 10:21:45 +08:00')!
    expect(edited).toBe('---\ndate: 2026-10-05 10:21:45 +08:00\n---\nBody')
    expect(readFrontMatterProperties(edited).date).toBe('2026-10-05 10:21:45 +08:00')
  })

  it('preserves complex list comments by declining a lossy visual edit', () => {
    const source = '---\ntags:\n  - one # keep this comment\n  - two\n---\nBody'
    expect(setFrontMatterProperty(source, 'tags', ['one', 'three'])).toBeUndefined()
  })

  it('creates Front Matter only after an explicit property edit and removes only the requested field', () => {
    expect(setFrontMatterProperty('Body\r\n', 'title', 'Example'))
      .toBe('---\r\ntitle: Example\r\n---\r\n\r\nBody\r\n')
    const source = '---\ntitle: Example\ntags: [one]\nunknown: preserved\n---\nBody'
    expect(setFrontMatterProperty(source, 'title', undefined)).toBe('---\ntags: [one]\nunknown: preserved\n---\nBody')
  })
})
