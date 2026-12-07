// @vitest-environment jsdom

import { history, undo } from '@codemirror/commands'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { validateMermaidMarkdown } from '../lib/mermaidValidation'
import { serializeEditorDocument } from './document'
import {
  createDraftlyPlugins,
  createFluentEditorTheme,
  createMarkdownModeExtensions,
} from './markdownModes'

const originalMarkdown = [
  '# Heading',
  '',
  'Text with **bold** and `code`.',
  '',
  '|a|b|',
  '|-|-|',
  '|x|y|',
  '',
  '![Example](example/image.png)',
  '',
  '```mermaid',
  'graph TD; A-->B;',
  '```',
  '',
].join('\r\n')

const liveMarkdown = (plugins: ReturnType<typeof createDraftlyPlugins>) =>
  createMarkdownModeExtensions('live', 'light', plugins)

describe('Draftly editor extensions', () => {
  let view: EditorView | undefined

  beforeEach(() => {
    Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] })
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => new DOMRect(),
    })
    Object.defineProperty(HTMLElement.prototype, 'getClientRects', { configurable: true, value: () => [] })
    Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => new DOMRect(),
    })
  })

  afterEach(() => {
    view?.destroy()
    view = undefined
    vi.restoreAllMocks()
  })

  it('keeps source, history, selection, table syntax and CRLF stable across mode and theme changes', async () => {
    const plugins = createDraftlyPlugins((src) => src)
    const mode = new Compartment()
    const theme = new Compartment()
    const state = EditorState.create({
      doc: originalMarkdown,
      extensions: [
        EditorState.lineSeparator.of('\r\n'),
        history(),
        mode.of(liveMarkdown(plugins)),
        theme.of(createFluentEditorTheme('light')),
      ],
    })
    view = new EditorView({ state, parent: document.body })

    const editorView = view
    const initialDoc = editorView.state.doc.toString()
    const serialize = () => serializeEditorDocument(editorView.state.doc, '\r\n')
    expect(serialize()).toBe(originalMarkdown)

    editorView.dispatch({ selection: { anchor: 4, head: 12 } })
    const selection = editorView.state.selection.main
    const insertionPosition = editorView.state.doc.length
    editorView.dispatch({ changes: { from: insertionPosition, insert: 'added' } })
    expect(editorView.state.doc.toString()).toBe(`${initialDoc}added`)

    editorView.dispatch({
      effects: [
        mode.reconfigure(createMarkdownModeExtensions('source', 'light', plugins)),
        theme.reconfigure(createFluentEditorTheme('dark')),
      ],
    })
    for (const [nextMode, nextTheme] of [
      ['split', 'light'],
      ['preview', 'dark'],
      ['live', 'light'],
    ] as const) {
      editorView.dispatch({
        effects: [
          mode.reconfigure(createMarkdownModeExtensions(nextMode, nextTheme, plugins)),
          theme.reconfigure(createFluentEditorTheme(nextTheme)),
        ],
      })
    }

    await new Promise((resolve) => window.setTimeout(resolve, 20))

    expect(view).toBe(editorView)
    expect(serialize()).toBe(`${originalMarkdown}added`)
    expect(editorView.state.selection.main).toEqual(selection)
    expect(editorView.dom.querySelector('.cm-draftly-image')).toBeNull()
    expect(undo(editorView)).toBe(true)
    expect(serialize()).toBe(originalMarkdown)
    expect(editorView.state.selection.main).toEqual(selection)
  })

  it('creates isolated Draftly plugin instances for each editor', () => {
    const first = createDraftlyPlugins((src) => src)
    const second = createDraftlyPlugins((src) => src)

    expect(first).not.toBe(second)
    expect(first[0]).not.toBe(second[0])
  })

  it('keeps table row layout decorated without normalizing the Markdown source', () => {
    const source = [
      '| Name | Value |',
      '| :--- | ---: |',
      ...Array.from({ length: 28 }, (_, index) => `| Row ${index + 1} | ${'cell content '.repeat(3)} |`),
      '',
      'After the table.',
    ].join('\n')
    const plugins = createDraftlyPlugins((src) => src)
    view = new EditorView({
      state: EditorState.create({ doc: source, extensions: [liveMarkdown(plugins)] }),
      parent: document.body,
    })

    expect(view.dom.querySelector('.cm-draftly-table-header-row')).not.toBeNull()
    expect(view.dom.querySelector('.cm-draftly-table-delimiter-row')).not.toBeNull()
    expect(view.dom.querySelectorAll('.cm-draftly-table-body-row').length).toBeGreaterThan(0)
    expect(view.state.doc.toString()).toBe(source)

    view.dispatch({ selection: { anchor: source.indexOf('Row 18') + 5 } })
    expect(view.dom.querySelector('.cm-draftly-table-header-row')).not.toBeNull()
    expect(view.state.doc.toString()).toBe(source)
  })

  it('keeps the extended Hexo Markdown syntax in source mode', () => {
    const source = [
      '==highlight==, H~2~O, and X^2^.',
      '',
      '| left | right |',
      '| --- | --- |',
      '| one | two |',
      '',
      '{% notel blue fa-circle-info Heads up %}',
      'Body',
      '{% endnotel %}',
    ].join('\n')
    const plugins = createDraftlyPlugins((src) => src)
    view = new EditorView({
      state: EditorState.create({ doc: source, extensions: [createMarkdownModeExtensions('source', 'light', plugins)] }),
      parent: document.body,
    })
    const names = new Set<string>()
    syntaxTree(view.state).iterate({ enter: (node) => { names.add(node.name) } })

    for (const name of ['Highlight', 'Subscript', 'Superscript', 'Table', 'HexoNotel']) expect(names.has(name)).toBe(true)
    expect(view.state.doc.toString()).toBe(source)
  })

  it('renders extended Markdown inside Hexo notes through the complete preview renderer', async () => {
    const source = [
      '{% notel blue fa-circle-info Heads up %}',
      '**Keep this.** ==marked==, H~2~O, and X^2^.',
      '',
      '*[HTML]: Hyper Text Markup Language',
      '',
      'HTML abbreviation.',
      '',
      'Term',
      ': Definition',
      '',
      'Footnote[^1].',
      '',
      '[^1]: Footnote text.',
      '',
      '<img src=x onerror=alert(1)>',
      '{% endnotel %}',
      'After',
    ].join('\n')
    const plugins = createDraftlyPlugins((src) => src)
    view = new EditorView({
      state: EditorState.create({ doc: source, selection: { anchor: source.length }, extensions: [liveMarkdown(plugins)] }),
      parent: document.body,
    })

    const note = view.dom.querySelector<HTMLElement>('.cm-hexo-notel')
    expect(note).not.toBeNull()
    await vi.waitFor(() => expect(note?.querySelector('.cm-hexo-notel__body strong')?.textContent).toBe('Keep this.'))
    expect(note?.querySelector('.cm-hexo-notel__body strong')?.textContent).toBe('Keep this.')
    expect(note?.querySelector('mark')?.textContent).toBe('marked')
    expect(note?.querySelector('sub')?.textContent).toBe('2')
    expect(note?.querySelector('sup')?.textContent).toBe('2')
    expect(note?.querySelector('abbr[title="Hyper Text Markup Language"]')?.textContent).toBe('HTML')
    expect(note?.querySelector('dl dd')?.textContent).toContain('Definition')
    expect(note?.querySelector('.footnote-ref')).not.toBeNull()
    expect(note?.querySelector('img')).toBeNull()
    expect(note?.textContent).toContain('<img src=x onerror=alert(1)>')
    expect(view.state.doc.toString()).toBe(source)
    view.dispatch({ selection: { anchor: source.indexOf('Warning') } })
    expect(view.state.doc.toString()).toBe(source)
  })

  it('summarizes valid Front Matter while keeping malformed YAML visible', () => {
    const source = '---\r\ntitle: Integration\r\ndate: 2024-01-02\r\nupdated: 2024-01-03\r\ntags:\r\n  - Markdown\r\ncategories:\r\n  - Hexo\r\npublished: false\r\n---\r\n\r\nBody'
    const plugins = createDraftlyPlugins((src) => src)
    view = new EditorView({
      state: EditorState.create({ doc: source, selection: { anchor: source.replace(/\r\n/g, '\n').length }, extensions: [EditorState.lineSeparator.of('\r\n'), liveMarkdown(plugins)] }),
      parent: document.body,
    })

    expect(view.dom.querySelector('.cm-hexo-frontmatter__title')?.textContent).toBe('Integration')
    expect(view.dom.querySelector('.cm-hexo-frontmatter__date')?.textContent).toBe('Date: 2024-01-02')
    expect(view.dom.querySelectorAll('.cm-hexo-frontmatter__date')[1]?.textContent).toBe('Updated: 2024-01-03')
    expect(view.dom.querySelector('.cm-hexo-frontmatter__tag')?.textContent).toBe('Tags: Markdown')
    expect(Array.from(view.dom.querySelectorAll('.cm-hexo-frontmatter__tag')).map((node) => node.textContent)).toContain('Categories: Hexo')
    expect(Array.from(view.dom.querySelectorAll('.cm-hexo-frontmatter__tag')).map((node) => node.textContent)).toContain('Unpublished')
    expect(serializeEditorDocument(view.state.doc, '\r\n')).toBe(source)
    view.destroy()
    view = new EditorView({
      state: EditorState.create({ doc: '---\ntitle: [broken\n---\n\nBody', extensions: [liveMarkdown(plugins)] }),
      parent: document.body,
    })
    expect(view.dom.querySelector('.cm-hexo-frontmatter')).toBeNull()
    expect(view.state.doc.toString()).toBe('---\ntitle: [broken\n---\n\nBody')
  })

  it('shows a default published state and keeps the Front Matter widget visible outside YAML', () => {
    const source = '---\ntitle: Example\n---\n\nBody'
    const plugins = createDraftlyPlugins((src) => src)
    view = new EditorView({
      state: EditorState.create({ doc: source, extensions: [liveMarkdown(plugins)] }),
      parent: document.body,
    })
    expect(view.dom.querySelector('.cm-hexo-frontmatter')).toBeNull()
    view.dispatch({ selection: { anchor: source.length } })
    expect(view.dom.querySelector('.cm-hexo-frontmatter__tag')?.textContent).toBe('Published')
    view.dispatch({ selection: { anchor: source.indexOf('title:') } })
    expect(view.dom.querySelector('.cm-hexo-frontmatter')).toBeNull()
    expect(view.state.doc.toString()).toBe(source)
  })

  it('renders nested link labels and reference links and images from syntax nodes', () => {
    const source = '[**Nested** label](https://example.com/a/(b).md "title")\n\n[Reference][post]\n\n![Diagram][image]\n\n[post]: https://example.com/post/ "post"\n[image]: https://example.com/image.png'
    const plugins = createDraftlyPlugins((src) => ({ url: src, resolved: true }))
    view = new EditorView({
      state: EditorState.create({ doc: source, selection: { anchor: source.length }, extensions: [liveMarkdown(plugins)] }),
      parent: document.body,
    })

    expect(view.dom.querySelectorAll('.cm-draftly-link-open')).toHaveLength(2)
    expect(view.dom.querySelector('.cm-draftly-link-label strong')?.textContent).toBe('Nested')
    expect(view.dom.querySelector('.cm-draftly-image')).not.toBeNull()
    expect(view.state.doc.toString()).toBe(source)
  })

  it('uses localized labels for editor resource widgets', () => {
    const labels = {
      openLink: '访问链接',
      linkToTemplate: '链接目标：{{url}}',
      image: '图片',
      imageNotFoundTemplate: '图片无法加载：{{source}}',
      publicAsset: '公开资源',
      frontMatter: 'YAML 元信息',
      date: '日期',
      updated: '更新于',
      tags: '标签',
      categories: '分类',
      published: '已发布',
      unpublished: '未发布',
    }
    const source = '---\ntitle: ""\n---\n\n[站点](https://example.com)\n\n![封面](https://example.com/cover.png)\n\n正文'
    const plugins = createDraftlyPlugins((src) => ({ url: src, resolved: true, publicAsset: src.includes('cover') }), [], labels)
    view = new EditorView({
      state: EditorState.create({ doc: source, selection: { anchor: source.length }, extensions: [liveMarkdown(plugins)] }),
      parent: document.body,
    })

    expect(view.dom.querySelector('.cm-draftly-link-open')?.getAttribute('aria-label')).toBe('访问链接: https://example.com')
    expect(view.dom.querySelector('.cm-draftly-link-styled')?.getAttribute('aria-label')).toBe('链接目标：https://example.com')
    expect(view.dom.querySelector('.cm-draftly-image-public-badge')?.textContent).toBe('公开资源')
    const image = view.dom.querySelector<HTMLImageElement>('.cm-draftly-image')
    image?.dispatchEvent(new Event('error'))
    expect(view.dom.querySelector('.cm-draftly-image-error')?.textContent).toBe('图片无法加载：封面')
    expect(view.dom.querySelector('.cm-hexo-frontmatter__title')?.textContent).toBe('YAML 元信息')
    expect(view.state.doc.toString()).toBe(source)
  })

  it('validates Mermaid fences independently of a mounted Markdown preview', async () => {
    expect(await validateMermaidMarkdown('# No chart')).toEqual([])

    const errors = await validateMermaidMarkdown('```mermaid\nnot a diagram\n```')
    expect(errors).toHaveLength(1)
    expect(errors[0]?.line).toBe(1)
  })
})
