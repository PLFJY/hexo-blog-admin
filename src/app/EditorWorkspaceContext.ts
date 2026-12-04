import { createContext, useContext } from 'react'

export type EditorWorkspaceContextValue = {
  focusMode: boolean
  setFocusMode: (value: boolean) => void
}

export const EditorWorkspaceContext = createContext<EditorWorkspaceContextValue | null>(null)

export function useEditorWorkspace() {
  return useContext(EditorWorkspaceContext)
}
