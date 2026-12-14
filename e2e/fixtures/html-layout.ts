import { Compartment, EditorState } from '@codemirror/state'
import { history } from '@codemirror/commands'
import { lineNumbers } from '@codemirror/view'
import { EditorView } from '@codemirror/view'
import { draftly, ThemeEnum } from 'draftly/editor'
import { HTMLPlugin } from 'draftly/plugins'
import article from './natsumi-browser-html.md?raw'
import { createDraftlyPlugins, createFluentEditorTheme, createMarkdownModeExtensions } from '../../src/editor/markdownModes'
import { InlineHTMLPlugin } from '../../src/editor/plugins/htmlBlocks'
import { HexoMermaidPlugin } from '../../src/editor/plugins/hexoMermaid'
import { SafeMathPlugin } from '../../src/editor/plugins/safeMath'

const resolver = (url: string) => url
const upstreamHTMLBaseline = new URLSearchParams(location.search).has('baseline')
const source = `${article}\n\n${[
  '# Geometry stress fixtures',
  'A set of additional block renderers follows the real Firefox Kit article excerpt.',
  '',
  '<div style="height:980px;padding:20px;border:1px solid #8884;background:#f5f5f5">',
  '  <p>Tall block starts here and is taller than the editor viewport.</p>',
  '  <p>Its height is supplied by the rendered HTML, not by the Markdown line count.</p>',
  '</div>',
  '',
  '<div style="max-width:760px;margin:auto;border:1px solid #8884;border-radius:8px;overflow:hidden">',
  '  <img src="https://assets.example.test/delayed.svg" alt="Delayed image" style="display:block;width:100%;aspect-ratio:4/3;object-fit:cover">',
  '  <p>First delayed block widget.</p>',
  '</div>',
  '',
  '<div style="max-width:640px;margin:auto;border:1px solid #8884;padding:12px">',
  '  <img src="https://assets.example.test/broken.svg" alt="Failed image" style="display:block;width:100%;aspect-ratio:16/9">',
  '  <p>Second block widget with a failed image.</p>',
  '</div>',
  '',
  '```mermaid',
  'graph TD',
  '  A[Start] --> B[Finish]',
  '```',
  '',
  '$$',
  '\\int_0^1 x^2 \\, dx = \\frac{1}{3}',
  '$$',
  '',
  '| Header | Value |',
  '| --- | --- |',
  ...Array.from({ length: 28 }, (_, index) => `| Row ${index + 1} | ${'cell content '.repeat(3)} |`),
].join('\n')}`
const plugins = createDraftlyPlugins(resolver, [
  new HexoMermaidPlugin({
    renderingLabel: 'Rendering diagram',
    syntaxErrorLabel: 'Diagram syntax error',
    renderErrorLabel: 'Diagram rendering error',
    diagramLabel: 'Diagram',
  }),
  new SafeMathPlugin(),
])
if (upstreamHTMLBaseline) {
  const htmlPluginIndex = plugins.findIndex((plugin) => plugin.name === 'html')
  if (htmlPluginIndex >= 0) plugins.splice(htmlPluginIndex, 1, new HTMLPlugin())
}
const liveExtensions = upstreamHTMLBaseline
  ? draftly({
    theme: ThemeEnum.LIGHT,
    plugins,
    defaultKeybindings: false,
    history: false,
    indentWithTab: false,
    highlightActiveLine: false,
    lineWrapping: true,
  })
  : createMarkdownModeExtensions('live', 'light', plugins)
const mode = new Compartment()
const theme = new Compartment()
const view = new EditorView({
  parent: document.querySelector<HTMLElement>('#editor')!,
  state: EditorState.create({
    doc: source,
    extensions: [
      history(),
      lineNumbers(),
      mode.of(liveExtensions),
      theme.of(createFluentEditorTheme('light')),
    ],
  }),
})

declare global {
  interface Window {
    __editorView: EditorView
    __originalEditorView: EditorView
    __editorSource: string
    __htmlBlockRanges: Array<{ from: number; to: number }>
    __setEditorMode: (nextMode: 'live' | 'source' | 'split' | 'preview', nextTheme: 'light' | 'dark') => void
  }
}

window.__editorView = view
window.__originalEditorView = view
// CodeMirror normalizes CRLF documents to LF; keep test offsets in that same
// coordinate space so string indexes map directly to document positions.
window.__editorSource = view.state.doc.toString()
window.__setEditorMode = (nextMode, nextTheme) => {
  view.dispatch({
    effects: [
      mode.reconfigure(createMarkdownModeExtensions(nextMode, nextTheme, plugins)),
      theme.reconfigure(createFluentEditorTheme(nextTheme)),
    ],
  })
}
Object.defineProperty(window, '__htmlBlockRanges', {
  configurable: true,
  get: () => upstreamHTMLBaseline
    ? []
    : view.state.field((plugins.find((plugin) => plugin.name === 'html') as InlineHTMLPlugin).htmlBlockDecorationField).blocks.map(({ from, to }) => ({ from, to })),
})
