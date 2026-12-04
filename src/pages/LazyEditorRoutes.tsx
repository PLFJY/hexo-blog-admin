import { lazy, Suspense } from 'react'
import { LoadingState } from '../components/LoadingState'

const DraftEditorPage = lazy(() => import('./DraftEditorPage').then((module) => ({ default: module.DraftEditorPage })))
const SourcePostEditorPage = lazy(() => import('./SourcePostEditorPage').then((module) => ({ default: module.SourcePostEditorPage })))
const CustomizeFileEditorPage = lazy(() => import('./CustomizeFileEditorPage').then((module) => ({ default: module.CustomizeFileEditorPage })))
const CustomizePanelPage = lazy(() => import('./CustomizePanelPage').then((module) => ({ default: module.CustomizePanelPage })))

export function DraftEditorRoute() {
  return <Suspense fallback={<LoadingState />}><DraftEditorPage /></Suspense>
}

export function SourcePostEditorRoute() {
  return <Suspense fallback={<LoadingState />}><SourcePostEditorPage /></Suspense>
}

export function CustomizeFileEditorRoute() {
  return <Suspense fallback={<LoadingState />}><CustomizeFileEditorPage /></Suspense>
}

export function CustomizePanelRoute() {
  return <Suspense fallback={<LoadingState />}><CustomizePanelPage /></Suspense>
}
