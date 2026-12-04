import type { Text } from '@codemirror/state'

export function serializeEditorDocument(doc: Text, lineSeparator: string): string {
  return doc.sliceString(0, doc.length, lineSeparator)
}
