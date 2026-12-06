import { isMap, isScalar, parseDocument, type YAMLMap } from 'yaml'

type FrontMatterRange = { start: number; end: number; closeStart: number; newline: '\n' | '\r\n' }

function findFrontMatter(markdown: string): FrontMatterRange | undefined {
  const firstNewline = markdown.indexOf('\n')
  if (firstNewline < 0) return undefined
  const newline: '\n' | '\r\n' = firstNewline > 0 && markdown[firstNewline - 1] === '\r' ? '\r\n' : '\n'
  const opening = markdown.slice(0, firstNewline).replace(/\r$/, '').replace(/^\uFEFF/, '')
  if (opening !== '---') return undefined
  const start = firstNewline + 1
  const closingLine = /^---[ \t]*\r?$/gm
  closingLine.lastIndex = start
  const match = closingLine.exec(markdown)
  if (!match) return undefined
  return { start, end: match.index, closeStart: match.index, newline }
}

function parseFrontMatter(markdown: string) {
  const range = findFrontMatter(markdown)
  if (!range) return undefined
  const document = parseDocument(markdown.slice(range.start, range.end), { uniqueKeys: true })
  if (document.errors.length || !isMap(document.contents)) return undefined
  return { range, document, contents: document.contents as YAMLMap }
}

function scalarString(value: unknown) {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

export function stripFrontMatter(markdown: string) {
  const parsed = parseFrontMatter(markdown)
  if (!parsed) return markdown
  const { range } = parsed
  const closingEnd = markdown.indexOf('\n', range.closeStart)
  if (closingEnd < 0) return ''
  const bodyStart = closingEnd + 1
  const separator = markdown[closingEnd - 1] === '\r' ? '\r\n' : '\n'
  return markdown.startsWith(separator, bodyStart) ? markdown.slice(bodyStart + separator.length) : markdown.slice(bodyStart)
}

export function extractFrontMatterTitle(markdown: string) {
  const parsed = parseFrontMatter(markdown)
  if (!parsed) return ''
  return scalarString(parsed.document.get('title'))
}

export function readFrontMatterBoolean(markdown: string, key: string): boolean | undefined {
  const parsed = parseFrontMatter(markdown)
  if (!parsed) return undefined
  const value = parsed.document.get(key)
  return typeof value === 'boolean' ? value : undefined
}

function replaceTopLevelValue(markdown: string, key: string, value: string) {
  const parsed = parseFrontMatter(markdown)
  if (!parsed) return undefined
  const pair = parsed.contents.items.find((item) => isScalar(item.key) && item.key.value === key)
  if (!pair) return undefined
  const node = pair.value
  if (node && typeof node === 'object' && 'range' in node && node.range) {
    const [from, to] = node.range as [number, number, number?]
    return `${markdown.slice(0, parsed.range.start + from)}${value}${markdown.slice(parsed.range.start + to)}`
  }
  if (!isScalar(pair.key) || !pair.key.range) return undefined
  const keyEnd = parsed.range.start + pair.key.range[1]
  const lineEnd = markdown.indexOf('\n', keyEnd)
  const end = lineEnd < 0 ? parsed.range.closeStart : Math.min(lineEnd, parsed.range.closeStart)
  const tail = markdown.slice(keyEnd, end)
  const colon = tail.indexOf(':')
  if (colon < 0) return undefined
  const comment = tail.slice(colon + 1).match(/(\s+#.*)$/)?.[1] ?? ''
  const replaceFrom = keyEnd + colon + 1
  return `${markdown.slice(0, replaceFrom)} ${value}${comment}${markdown.slice(replaceFrom + tail.slice(colon + 1).length)}`
}

function addTopLevelValue(markdown: string, key: string, value: string) {
  const range = findFrontMatter(markdown)
  if (!range) {
    const newline = markdown.includes('\r\n') ? '\r\n' : '\n'
    return `---${newline}${key}: ${value}${newline}---${newline}${newline}${markdown}`
  }
  const prefix = markdown.slice(0, range.closeStart)
  const suffix = markdown.slice(range.closeStart)
  const separator = prefix.endsWith(range.newline) || prefix.length === range.start ? '' : range.newline
  return `${prefix}${separator}${key}: ${value}${range.newline}${suffix}`
}

export function setFrontMatterBoolean(markdown: string, key: string, value: boolean) {
  const scalar = replaceTopLevelValue(markdown, key, value ? 'true' : 'false')
  if (findFrontMatter(markdown) && !parseFrontMatter(markdown)) return markdown
  return scalar ?? addTopLevelValue(markdown, key, value ? 'true' : 'false')
}

function hasUsableDate(value: unknown) {
  if (value instanceof Date) return Number.isFinite(value.getTime())
  const trimmed = scalarString(value).trim()
  return Boolean(trimmed) && Number.isFinite(Date.parse(trimmed))
}

export function ensureFrontMatterDate(markdown: string, dateIso = new Date().toISOString()) {
  const parsed = parseFrontMatter(markdown)
  if (!parsed) {
    if (findFrontMatter(markdown)) return markdown
    const newline = markdown.includes('\r\n') ? '\r\n' : '\n'
    return `---${newline}date: ${dateIso}${newline}---${newline}${newline}${markdown}`
  }
  const current = parsed.document.get('date')
  if (hasUsableDate(current)) return markdown
  const scalar = replaceTopLevelValue(markdown, 'date', dateIso)
  return scalar ?? addTopLevelValue(markdown, 'date', dateIso)
}

/** Checks whether a saved document differs only by the date added during server-side draft creation. */
export function matchesMarkdownAfterDateNormalization(markdown: string, savedMarkdown: string) {
  if (markdown === savedMarkdown) return true
  const saved = parseFrontMatter(savedMarkdown)
  if (!saved) return false
  const date = saved.document.get('date')
  if (!hasUsableDate(date)) return false
  const savedDate = date instanceof Date ? date.toISOString() : scalarString(date).trim()
  return ensureFrontMatterDate(markdown, savedDate) === savedMarkdown
}
