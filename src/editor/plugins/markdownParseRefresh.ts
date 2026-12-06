import { forceParsing, syntaxTreeAvailable } from '@codemirror/language'
import { StateEffect, Transaction, type Extension } from '@codemirror/state'
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'

export const refreshMarkdownBlockDecorations = StateEffect.define<void>()

/** Parse the active viewport in short tasks; CodeMirror dispatches when the tree advances. */
export function markdownParseRefreshExtension(): Extension {
  return ViewPlugin.fromClass(class {
    private timer: number | undefined
    private refreshPending = false
    private destroyed = false
    private parseAttempts = 0
    private parsedDocument: object | undefined
    private parsedTo = 0
    private readonly view: EditorView

    constructor(view: EditorView) {
      this.view = view
      this.schedule()
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.transactions.some((transaction) => transaction.reconfigured)) {
        this.parseAttempts = 0
        this.parsedDocument = undefined
        this.parsedTo = 0
        this.schedule()
      } else if (update.viewportChanged && (this.parsedDocument !== update.state.doc || this.parsedTo < update.view.viewport.to)) {
        this.parseAttempts = 0
        this.schedule()
      }
    }

    destroy() {
      this.destroyed = true
      if (this.timer !== undefined) window.clearTimeout(this.timer)
    }

    private schedule() {
      if (this.timer !== undefined) return
      this.timer = window.setTimeout(() => {
        this.timer = undefined
        const document = this.view.state.doc
        const target = Math.min(this.view.viewport.to, document.length)
        this.parseAttempts += 1
        const parsed = forceParsing(this.view, target, 6)
        if (parsed) {
          const needsRefresh = this.parsedDocument !== document || this.parsedTo < target
          this.parsedDocument = document
          this.parsedTo = Math.max(this.parsedTo, target)
          if (needsRefresh) this.refreshDecorations()
        }
        if (!syntaxTreeAvailable(this.view.state, target) && this.parseAttempts < 120) this.schedule()
      }, 16)
    }

    private refreshDecorations() {
      if (this.refreshPending) return
      this.refreshPending = true
      queueMicrotask(() => {
        this.refreshPending = false
        if (this.destroyed) return
        this.view.dispatch({
          effects: refreshMarkdownBlockDecorations.of(undefined),
          annotations: Transaction.addToHistory.of(false),
        })
      })
    }
  })
}
