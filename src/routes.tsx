import { createBrowserRouter, Navigate } from 'react-router'
import { AppShell } from './app/AppShell'
import { AuthGate } from './app/AuthGate'
import { SetupGate } from './app/SetupGate'
import { DashboardPage } from './pages/DashboardPage'
import { CachePage } from './pages/CachePage'
import { CustomizeHomePage } from './pages/CustomizeHomePage'
import { DraftsPage } from './pages/DraftsPage'
import { PostsPage } from './pages/PostsPage'
import { SettingsPage } from './pages/SettingsPage'
import { LoginPage } from './pages/LoginPage'
import { AppErrorPage } from './pages/AppErrorPage'
import { NotFoundPage } from './pages/NotFoundPage'
import {
  CustomizeFileEditorRoute,
  CustomizePanelRoute,
  DraftEditorRoute,
  SourcePostEditorRoute,
} from './pages/LazyEditorRoutes'

export const router = createBrowserRouter([
  {
    path: '/login',
    element: <LoginPage />,
    errorElement: <AppErrorPage />,
  },
  {
    path: '/',
    element: <AppShell />,
    errorElement: <AppErrorPage />,
    children: [
      {
        element: <SetupGate />,
        children: [
          {
            element: <AuthGate />,
            children: [
              { index: true, element: <DashboardPage /> },
              { path: 'posts', element: <PostsPage /> },
              { path: 'posts/edit', element: <SourcePostEditorRoute />, handle: { layout: 'editor-workspace' } },
              { path: 'drafts', element: <DraftsPage /> },
              { path: 'drafts/edit', element: <DraftEditorRoute />, handle: { layout: 'editor-workspace' } },
              { path: 'cache', element: <CachePage /> },
              { path: 'hexo-settings', element: <CustomizeHomePage scope="hexo" /> },
              { path: 'theme-settings', element: <CustomizeHomePage scope="theme" /> },
              { path: 'hexo-settings/panel/:panelId', element: <CustomizePanelRoute /> },
              { path: 'theme-settings/panel/:panelId', element: <CustomizePanelRoute /> },
              { path: 'hexo-settings/file/:fileId', element: <CustomizeFileEditorRoute /> },
              { path: 'theme-settings/file/:fileId', element: <CustomizeFileEditorRoute /> },
              { path: 'customize', element: <Navigate to="/hexo-settings" replace /> },
              { path: 'customize/panel/:panelId', element: <CustomizePanelRoute /> },
              { path: 'customize/file/:fileId', element: <CustomizeFileEditorRoute /> },
              { path: 'settings', element: <SettingsPage /> },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])
