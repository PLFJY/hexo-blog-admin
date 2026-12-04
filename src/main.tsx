import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { AppThemeProvider } from './app/ThemeProvider'
import './i18n'
import { router } from './routes'
import './styles/global.css'
import { installHotUpdateRecovery } from './lib/hotUpdateRecovery'

installHotUpdateRecovery()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppThemeProvider>
      <RouterProvider router={router} />
    </AppThemeProvider>
  </StrictMode>,
)
