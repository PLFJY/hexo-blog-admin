import { syntaxTree } from '@codemirror/language'
import { type Completion, type CompletionContext } from '@codemirror/autocomplete'

const htmlTags = [
  'a', 'abbr', 'article', 'aside', 'audio', 'b', 'blockquote', 'body', 'br', 'button', 'canvas',
  'caption', 'code', 'col', 'colgroup', 'data', 'dd', 'del', 'details', 'div', 'dl', 'dt', 'em',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head',
  'header', 'hr', 'html', 'i', 'iframe', 'img', 'input', 'ins', 'kbd', 'label', 'legend', 'li',
  'main', 'mark', 'nav', 'ol', 'optgroup', 'option', 'p', 'picture', 'pre', 'progress', 'q', 's',
  'samp', 'section', 'select', 'small', 'source', 'span', 'strong', 'sub', 'summary', 'sup', 'table',
  'tbody', 'td', 'textarea', 'tfoot', 'th', 'thead', 'time', 'tr', 'u', 'ul', 'var', 'video',
]

const voidTags = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
])

function isInsideCode(state: CompletionContext['state'], position: number) {
  let node = syntaxTree(state).resolveInner(position, -1)
  while (true) {
    if (/code|fence/i.test(node.name)) return true
    const parent = node.parent
    if (!parent) break
    node = parent
  }
  return false
}

function htmlTagCompletion(context: CompletionContext) {
  const match = context.matchBefore(/<\/?[\w:-]*$/)
  if (!match || !match.text.startsWith('<') || isInsideCode(context.state, context.pos)) return null

  const closing = match.text.startsWith('</')
  const prefixLength = closing ? 2 : 1
  const query = match.text.slice(prefixLength).toLowerCase()
  const from = match.from + prefixLength
  const options: Completion[] = htmlTags
    .filter((tag) => tag.startsWith(query))
    .map((tag) => ({
      label: tag,
      type: 'keyword',
      apply: (view, _completion, applyFrom, to) => {
        const insert = closing
          ? `${tag}>`
          : voidTags.has(tag)
            ? `${tag}>`
            : `${tag}></${tag}>`
        const cursor = closing || voidTags.has(tag) ? applyFrom + insert.length : applyFrom + tag.length + 1
        view.dispatch({
          changes: { from: applyFrom, to, insert },
          selection: { anchor: cursor },
          userEvent: 'input.complete',
        })
      },
    }))

  return options.length
    ? { from, options, validFor: /^[\w:-]*$/ }
    : null
}

export { htmlTagCompletion }
