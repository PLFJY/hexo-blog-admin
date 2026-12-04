import { createRoot } from 'react-dom/client'
import { AppThemeProvider } from '../../src/app/ThemeProvider'
import { MarkdownEditor } from '../../src/components/MarkdownEditor'
import '../../src/i18n'

const root = document.querySelector<HTMLElement>('#root')!

createRoot(root).render(
  <AppThemeProvider>
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', minWidth: 0 }}>
      <MarkdownEditor
        value={'# Formatting\n\nSelect this text to test the toolbar.'}
        onChange={() => undefined}
        mode="source"
      />
    </div>
  </AppThemeProvider>,
)
