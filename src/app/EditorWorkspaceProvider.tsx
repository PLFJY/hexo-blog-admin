import type { ReactNode } from 'react'
import { EditorWorkspaceContext, type EditorWorkspaceContextValue } from './EditorWorkspaceContext'

export function EditorWorkspaceProvider({
  value,
  children,
}: {
  value: EditorWorkspaceContextValue
  children: ReactNode
}) {
  return <EditorWorkspaceContext.Provider value={value}>{children}</EditorWorkspaceContext.Provider>
}
