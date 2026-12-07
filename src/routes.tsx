import { createBrowserRouter, Navigate } from 'react-router'
import { PageTransitionOutlet } from './app/PageTransitionOutlet'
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
            children: [{ element: <PageTransitionOutlet />, children: [
              { index: true, element: <DashboardPage />, handle: { navigation: 'dashboard' } },
              { path: 'posts', element: <PostsPage />, handle: { navigation: 'posts' } },
              { path: 'posts/edit', element: <SourcePostEditorRoute />, handle: { layout: 'editor-workspace', navigation: 'posts' } },
              { path: 'drafts', element: <DraftsPage />, handle: { navigation: 'drafts' } },
              { path: 'drafts/edit', element: <DraftEditorRoute />, handle: { layout: 'editor-workspace', navigation: 'drafts' } },
              { path: 'cache', element: <CachePage />, handle: { navigation: 'cache' } },
              { path: 'hexo-settings', element: <CustomizeHomePage scope="hexo" />, handle: { navigation: 'hexo-settings' } },
              { path: 'theme-settings', element: <CustomizeHomePage scope="theme" />, handle: { navigation: 'theme-settings' } },
              { path: 'hexo-settings/panel/:panelId', element: <CustomizePanelRoute />, handle: { navigation: 'hexo-settings' } },
              { path: 'theme-settings/panel/:panelId', element: <CustomizePanelRoute />, handle: { navigation: 'theme-settings' } },
              { path: 'hexo-settings/file/:fileId', element: <CustomizeFileEditorRoute />, handle: { navigation: 'hexo-settings' } },
              { path: 'theme-settings/file/:fileId', element: <CustomizeFileEditorRoute />, handle: { navigation: 'theme-settings' } },
              { path: 'customize', element: <Navigate to="/hexo-settings" replace />, handle: { navigation: 'hexo-settings' } },
              { path: 'customize/panel/:panelId', element: <CustomizePanelRoute />, handle: { navigation: 'hexo-settings' } },
              { path: 'customize/file/:fileId', element: <CustomizeFileEditorRoute />, handle: { navigation: 'hexo-settings' } },
              { path: 'settings', element: <SettingsPage />, handle: { navigation: 'settings' } },
              { path: '*', element: <NotFoundPage /> },
            ] }],
          },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])
