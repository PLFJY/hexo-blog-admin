import type MarkdownIt from 'markdown-it'

const notelOpening = /^ {0,3}\{%\s*notel\s+([a-z][a-z0-9-]{0,31})\s+([a-z][a-z0-9-]{0,63})\s+(.+?)\s*%\}\s*$/i
const notelClosing = /^ {0,3}\{%\s*endnotel\s*%\}\s*$/i

export function hexoNotelPlugin(md: MarkdownIt) {
  md.block.ruler.before('fence', 'hexo_notel', (state, startLine, endLine, silent) => {
    const start = state.bMarks[startLine]! + state.tShift[startLine]!
    const open = state.src.slice(start, state.eMarks[startLine]!).match(notelOpening)
    if (!open) return false

    let closeLine = startLine + 1
    while (closeLine < endLine) {
      const lineStart = state.bMarks[closeLine]! + state.tShift[closeLine]!
      if (notelClosing.test(state.src.slice(lineStart, state.eMarks[closeLine]!))) break
      closeLine += 1
    }
    if (closeLine >= endLine) return false
    if (silent) return true

    const token = state.push('hexo_notel', 'aside', 0)
    token.block = true
    token.map = [startLine, closeLine + 1]
    token.meta = { color: open[1]!.toLowerCase(), icon: open[2]!, title: open[3]!.trim() }
    token.content = state.getLines(startLine + 1, closeLine, state.blkIndent, true)
    state.line = closeLine + 1
    return true
  })

  md.renderer.rules.hexo_notel = (tokens, index, _options, env) => {
    const token = tokens[index]!
    const { color, icon, title } = token.meta as { color: string; icon: string; title: string }
    const escape = md.utils.escapeHtml
    const lineForRenderedLine = (env as { lineForRenderedLine?: (line: number) => number }).lineForRenderedLine
    const sourceLine = token.map ? lineForRenderedLine?.(token.map[0] + 1) ?? token.map[0] + 1 : undefined
    const sourceAttr = sourceLine ? ` data-source-line="${sourceLine}"` : ''
    const iconText = escape(icon)
    return `<aside class="hba-hexo-notel hba-hexo-notel--${escape(color)}"${sourceAttr}><header><span class="hba-hexo-notel__icon" aria-hidden="true">${iconText}</span><strong>${escape(title)}</strong></header>${md.render(token.content, env)}</aside>\n`
  }
}
