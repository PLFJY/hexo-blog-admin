import { isMap, isScalar, isSeq, parseDocument, stringify, YAMLMap } from 'yaml'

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

function startsWithFrontMatter(markdown: string) {
  const firstNewline = markdown.indexOf('\n')
  const firstLine = markdown.slice(0, firstNewline < 0 ? undefined : firstNewline).replace(/\r$/, '').replace(/^\uFEFF/, '')
  return firstLine === '---'
}

function parseFrontMatter(markdown: string) {
  const range = findFrontMatter(markdown)
  if (!range) return undefined
  const document = parseDocument(markdown.slice(range.start, range.end), { uniqueKeys: true, schema: 'core' })
  if (document.errors.length || (document.contents !== null && !isMap(document.contents))) return undefined
  return { range, document, contents: document.contents === null ? new YAMLMap() : document.contents as YAMLMap }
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

export type FrontMatterProperties = {
  status: 'missing' | 'invalid' | 'valid'
  title?: string
  date?: string
  updated?: string
  tags?: string[]
  tagsEditable: boolean
  categories?: string[]
  categoriesEditable: boolean
  published?: boolean
  publishedInvalid: boolean
}

export type FrontMatterPropertyKey = 'title' | 'date' | 'updated' | 'tags' | 'categories' | 'published'
export type FrontMatterPropertyValue = string | string[] | boolean | undefined
export type FrontMatterPropertyEdit = {
  key: FrontMatterPropertyKey
  value: FrontMatterPropertyValue
  expectedValue: FrontMatterPropertyValue
  expectedPublishedInvalid?: boolean
}

function readPropertyScalar(document: ReturnType<typeof parseDocument>, key: string): string | undefined {
  const value = document.get(key)
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString()
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  return undefined
}

function readFlatStringList(document: ReturnType<typeof parseDocument>, key: string) {
  const node = document.get(key, true)
  if (!node) return { value: undefined, editable: true }
  if (isScalar(node)) {
    if (node.value === null) return { value: undefined, editable: true }
    if (typeof node.value !== 'string') return { value: undefined, editable: false }
    return { value: [node.value], editable: true }
  }
  if (!isSeq(node)) return { value: undefined, editable: false }
  const values: string[] = []
  for (const item of node.items) {
    if (!isScalar(item) || typeof item.value !== 'string') return { value: undefined, editable: false }
    values.push(item.value)
  }
  return { value: values, editable: true }
}

export function readFrontMatterProperties(markdown: string): FrontMatterProperties {
  const parsed = parseFrontMatter(markdown)
  if (!parsed) {
    const firstLine = markdown.slice(0, markdown.indexOf('\n') < 0 ? undefined : markdown.indexOf('\n')).replace(/^\uFEFF/, '').replace(/\r$/, '')
    return {
      status: firstLine === '---' ? 'invalid' : 'missing',
      tagsEditable: firstLine !== '---',
      categoriesEditable: firstLine !== '---',
      publishedInvalid: false,
    }
  }
  const tags = readFlatStringList(parsed.document, 'tags')
  const categories = readFlatStringList(parsed.document, 'categories')
  const publishedNode = parsed.document.get('published', true)
  const publishedValue = parsed.document.get('published')
  return {
    status: 'valid',
    title: readPropertyScalar(parsed.document, 'title'),
    date: readPropertyScalar(parsed.document, 'date'),
    updated: readPropertyScalar(parsed.document, 'updated'),
    tags: tags.value,
    tagsEditable: tags.editable,
    categories: categories.value,
    categoriesEditable: categories.editable,
    published: typeof publishedValue === 'boolean' ? publishedValue : undefined,
    publishedInvalid: Boolean(publishedNode && typeof publishedValue !== 'boolean'),
  }
}

function serializeString(value: string, previous: unknown): string {
  if (isScalar(previous) && previous.type === 'QUOTE_DOUBLE') return JSON.stringify(value)
  if (isScalar(previous) && previous.type === 'QUOTE_SINGLE') return `'${value.replaceAll("'", "''")}'`
  if (isScalar(previous) && previous.type === 'PLAIN' && value && !/^[\s#,[\]{}&*!|>'"%@`]|:\s|\s#|[\r\n]/.test(value)) {
    const parsed = parseDocument(value, { schema: 'core' })
    if (!parsed.errors.length && isScalar(parsed.contents) && typeof parsed.contents.value === 'string' && parsed.contents.value === value) return value
  }
  return stringify(value).trim()
}

function commentStart(line: string) {
  let quote = ''
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]!
    if (character === '\\' && quote === '"') {
      index += 1
      continue
    }
    if (quote) {
      if (character === quote) {
        if (quote === "'" && line[index + 1] === "'") index += 1
        else quote = ''
      }
    } else if (character === '"' || character === "'") quote = character
    else if (character === '#' && (index === 0 || /\s/.test(line[index - 1]!))) return index
  }
  return -1
}

function removeTopLevelValue(markdown: string, parsed: NonNullable<ReturnType<typeof parseFrontMatter>>, key: string) {
  if (parsed.contents.flow) return undefined
  const pair = parsed.contents.items.find((item) => isScalar(item.key) && item.key.value === key)
  if (!pair?.key || !isScalar(pair.key) || !pair.key.range) return markdown
  const keyStart = parsed.range.start + pair.key.range[0]
  const lineStart = markdown.lastIndexOf('\n', keyStart - 1) + 1
  const lineEndIndex = markdown.indexOf('\n', keyStart)
  const lineEnd = lineEndIndex < 0 || lineEndIndex > parsed.range.closeStart ? parsed.range.closeStart : lineEndIndex
  const line = markdown.slice(lineStart, lineEnd)
  const comment = commentStart(line)
  const value = pair.value
  let removeEnd = lineEnd < markdown.length && markdown[lineEnd] === '\n' ? lineEnd + 1 : lineEnd
  const keyLineEnd = removeEnd
  if (value && typeof value === 'object' && 'range' in value && value.range && (isMap(value) || isSeq(value) || (isScalar(value) && (value.type === 'BLOCK_LITERAL' || value.type === 'BLOCK_FOLDED')))) {
    removeEnd = Math.max(removeEnd, parsed.range.start + value.range[1])
  }
  if (comment >= 0) {
    const indent = line.match(/^\s*/)?.[0] ?? ''
    const suffix = line.slice(comment).replace(/\r$/, '')
    const newline = lineEnd < markdown.length && markdown[lineEnd] === '\n' ? (lineEnd > 0 && markdown[lineEnd - 1] === '\r' ? '\r\n' : '\n') : ''
    if (removeEnd > keyLineEnd) {
      if (markdown.startsWith('\r\n', removeEnd)) removeEnd += 2
      else if (markdown[removeEnd] === '\n') removeEnd += 1
    }
    return `${markdown.slice(0, lineStart)}${indent}${suffix}${newline}${markdown.slice(removeEnd)}`
  }
  return `${markdown.slice(0, lineStart)}${markdown.slice(removeEnd)}`
}

function serializeStringList(values: string[], previous: unknown, markdown: string, rangeStart: number, rangeEnd: number): string | undefined {
  if (!isSeq(previous)) {
    return `[${values.map((value) => serializeString(value, undefined)).join(', ')}]`
  }
  const existingText = markdown.slice(rangeStart, rangeEnd)
  if (existingText.includes('#') || previous.items.some((item) => !isScalar(item) || typeof item.value !== 'string')) return undefined
  const items = values.map((value, index) => serializeString(value, previous.items[index] ?? previous.items.at(-1)))
  if (previous.flow) return `[${items.join(', ')}]`
  if (items.length === 0) return '[]'
  const indent = markdown.slice(markdown.lastIndexOf('\n', rangeStart - 1) + 1, rangeStart).match(/^\s*/)?.[0] ?? ''
  return items.map((value) => `- ${value}`).join(`\n${indent}`)
}

function validatePropertyEdit(markdown: string, key: FrontMatterPropertyKey, value: FrontMatterPropertyValue) {
  const parsed = parseFrontMatter(markdown)
  if (!parsed) return undefined
  const actual = (parsed.document.toJSON() as Record<string, unknown> | null)?.[key]
  if (value === undefined) return actual === undefined ? markdown : undefined
  if (Array.isArray(value)) {
    return Array.isArray(actual) && actual.length === value.length && actual.every((item, index) => typeof item === 'string' && item === value[index]) ? markdown : undefined
  }
  if (typeof value === 'boolean') return typeof actual === 'boolean' && actual === value ? markdown : undefined
  return typeof actual === 'string' && actual === value ? markdown : undefined
}

/** Applies one user-requested property edit while preserving unrelated YAML source text. */
export function setFrontMatterProperty(
  markdown: string,
  key: 'title' | 'date' | 'updated' | 'tags' | 'categories' | 'published',
  value: string | string[] | boolean | undefined,
): string | undefined {
  const parsed = parseFrontMatter(markdown)
  if (!parsed) {
    if (startsWithFrontMatter(markdown)) return undefined
    const newline = markdown.includes('\r\n') ? '\r\n' : '\n'
    const bom = markdown.startsWith('\uFEFF') ? '\uFEFF' : ''
    markdown = `${bom}---${newline}${key}: ${Array.isArray(value) ? `[${value.map((item) => serializeString(item, undefined)).join(', ')}]` : typeof value === 'boolean' ? String(value) : serializeString(value ?? '', undefined)}${newline}---${newline}${newline}${markdown.slice(bom.length)}`
    return validatePropertyEdit(markdown, key, value)
  }

  const previous = parsed.document.get(key, true)
  if (value === undefined) return validatePropertyEdit(removeTopLevelValue(markdown, parsed, key) ?? '', key, value)
  let serialized: string | undefined
  if (Array.isArray(value)) {
    if (key !== 'tags' && key !== 'categories') return undefined
    const range = previous && typeof previous === 'object' && 'range' in previous
      ? (previous.range as [number, number, number?])
      : undefined
    serialized = serializeStringList(value, previous, markdown, range ? parsed.range.start + range[0] : parsed.range.closeStart, range ? parsed.range.start + range[1] : parsed.range.closeStart)
    if (serialized === undefined) return undefined
    if (isSeq(previous) && !previous.flow && range) {
      const rangeEnd = parsed.range.start + range[1]
      const suffix = markdown.slice(rangeEnd)
      if (suffix && !suffix.startsWith('\n') && !suffix.startsWith('\r')) serialized += parsed.range.newline
    }
  } else if (typeof value === 'boolean') {
    if (key !== 'published') return undefined
    serialized = String(value)
  } else {
    if (key === 'published') return undefined
    serialized = serializeString(value, previous)
  }

  if (isScalar(previous) && previous.value === null && previous.range && previous.range[0] === previous.range[1]) {
    return validatePropertyEdit(replaceTopLevelValue(markdown, key, serialized) ?? '', key, value)
  }
  if (previous && typeof previous === 'object' && 'range' in previous && previous.range) {
    const [from, to] = previous.range as [number, number, number?]
    return validatePropertyEdit(`${markdown.slice(0, parsed.range.start + from)}${serialized}${markdown.slice(parsed.range.start + to)}`, key, value)
  }
  if (parsed.contents.flow) return undefined
  return validatePropertyEdit(addTopLevelValue(markdown, key, serialized), key, value)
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
  if (node && typeof node === 'object' && 'range' in node && node.range && !(isScalar(node) && node.value === null && node.range[0] === node.range[1])) {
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
  const carriageReturn = tail.endsWith('\r') ? '\r' : ''
  const comment = tail.slice(colon + 1).replace(/\r$/, '').match(/([ \t]+#.*)$/)?.[1] ?? ''
  const replaceFrom = keyEnd + colon + 1
  return `${markdown.slice(0, replaceFrom)} ${value}${comment}${carriageReturn}${markdown.slice(replaceFrom + tail.slice(colon + 1).length)}`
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
  if (startsWithFrontMatter(markdown) && !parseFrontMatter(markdown)) return markdown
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
    if (startsWithFrontMatter(markdown)) return markdown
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
