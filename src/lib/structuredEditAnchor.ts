import type { ChangeDesc } from '@codemirror/state'

export type StructuredEditAnchor = { from: number; to: number; conflicted?: boolean }

/** Map an open dialog's target through unrelated document edits, or flag overlap. */
export function mapStructuredEditAnchor(anchor: StructuredEditAnchor, changes: ChangeDesc): StructuredEditAnchor {
  let touched = anchor.conflicted === true
  if (!touched) {
    changes.iterChangedRanges((from, to) => {
      if (from === to) {
        if (from >= anchor.from && from <= anchor.to) touched = true
      } else if (from < anchor.to && to > anchor.from) {
        touched = true
      }
    })
  }
  return {
    ...anchor,
    from: changes.mapPos(anchor.from, anchor.from === anchor.to ? 1 : -1),
    to: changes.mapPos(anchor.to, 1),
    ...(touched ? { conflicted: true } : {}),
  }
}
