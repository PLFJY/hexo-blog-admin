import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { EditorView } from '@codemirror/view'
import { AppThemeProvider } from '../../src/app/ThemeProvider'
import { ArticleMarkdownWorkspace } from '../../src/components/ArticleMarkdownWorkspace'
import thunderbird from './thunderbird-outlook.md?raw'
import natsumi from './natsumi-browser-html.md?raw'
import '../../src/i18n'
import '../../src/styles/global.css'
const article = location.search.includes('natsumi') ? natsumi : thunderbird
const resolveResourceUrl = (url: string) => ({ url: `https://assets.example.test/${url}`, resolved: true })
Object.defineProperty(window, '__editorView', {
  get: () => EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!),
})
Object.defineProperty(window, '__editorSource', { get: () => article.replace(/\r\n/g, '\n') })

export function Fixture() {
  const [value, setValue] = useState(article)
  return <AppThemeProvider>
    <div style={{ height: 740, width: '100%', display: 'flex', minWidth: 0 }}>
      <ArticleMarkdownWorkspace markdown={value} onChange={setValue} resolveResourceUrl={resolveResourceUrl} auxiliaryPanel={<div>Document info</div>} />
    </div>
  </AppThemeProvider>
}
createRoot(document.getElementById('root')!).render(<Fixture />)

