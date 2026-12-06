export type MarkdownTextReplacement = {
  oldText: string
  newText: string
}

export type MarkdownImageReference = {
  path: string
  pathFrom: number
  pathTo: number
  wholeFrom: number
  wholeTo: number
}

function findUnescapedClosing(text: string, start: number, closing: string) {
  for (let index = start; index < text.length; index += 1) {
    if (text[index] === '\\') {
      index += 1
      continue
    }
    if (text[index] === closing) return index
  }
  return -1
}

function findInlineCodeEnd(line: string, start: number, tickCount: number) {
  const marker = '`'.repeat(tickCount)
  let cursor = start + tickCount
  while (cursor < line.length) {
    const found = line.indexOf(marker, cursor)
    if (found < 0) return line.length
    let runEnd = found + tickCount
    while (line[runEnd] === '`') runEnd += 1
    if (runEnd - found === tickCount) return runEnd
    cursor = runEnd
  }
  return line.length
}

function findHtmlTagEnd(line: string, start: number) {
  let quote = ''
  for (let index = start; index < line.length; index += 1) {
    const character = line[index]!
    if (quote) {
      if (character === quote) quote = ''
    } else if (character === '"' || character === "'") {
      quote = character
    } else if (character === '>') {
      return index + 1
    }
  }
  return -1
}

function parseInlineMarkdownImage(line: string, start: number) {
  if (!line.startsWith('![', start)) return undefined
  const altEnd = findUnescapedClosing(line, start + 2, ']')
  if (altEnd < 0) return undefined
  let openParen = altEnd + 1
  while (/\s/.test(line[openParen] ?? '')) openParen += 1
  if (line[openParen] !== '(') return undefined
  let pathFrom = openParen + 1
  while (/\s/.test(line[pathFrom] ?? '')) pathFrom += 1
  const angleWrapped = line[pathFrom] === '<'
  if (angleWrapped) pathFrom += 1
  const pathStart = pathFrom
  let depth = 0
  for (let index = pathFrom; index < line.length; index += 1) {
    const character = line[index]!
    if (character === '\\') {
      index += 1
      continue
    }
    if (angleWrapped && character === '>') {
      let closeParen = index + 1
      while (/\s/.test(line[closeParen] ?? '')) closeParen += 1
      if (line[closeParen] !== ')') return undefined
      return { pathFrom: pathStart, pathTo: index, wholeTo: closeParen + 1 }
    }
    if (!angleWrapped && character === '(') depth += 1
    if (!angleWrapped && character === ')') {
      if (depth === 0) return { pathFrom: pathStart, pathTo: index, wholeTo: index + 1 }
      depth -= 1
    }
    if (!angleWrapped && /\s/.test(character)) {
      const closeParen = line.indexOf(')', index)
      if (closeParen < 0) return undefined
      return { pathFrom: pathStart, pathTo: index, wholeTo: closeParen + 1 }
    }
  }
  return undefined
}

/** Finds image URL spans in Markdown image syntax and HTML img tags, excluding code. */
export function findMarkdownImageReferences(markdown: string): MarkdownImageReference[] {
  const references: MarkdownImageReference[] = []
  let offset = 0
  let fence: { marker: '`' | '~'; length: number } | undefined

  while (offset < markdown.length) {
    const newlineIndex = markdown.indexOf('\n', offset)
    const lineEnd = newlineIndex < 0 ? markdown.length : newlineIndex
    const line = markdown.slice(offset, lineEnd).replace(/\r$/, '')
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence.marker === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`).test(line)
      if (close) fence = undefined
      offset = newlineIndex < 0 ? markdown.length : newlineIndex + 1
      continue
    }
    if (fenceMatch) {
      fence = { marker: fenceMatch[1]![0] as '`' | '~', length: fenceMatch[1]!.length }
      offset = newlineIndex < 0 ? markdown.length : newlineIndex + 1
      continue
    }

    let index = 0
    while (index < line.length) {
      if (line[index] === '`') {
        let runEnd = index + 1
        while (line[runEnd] === '`') runEnd += 1
        index = findInlineCodeEnd(line, index, runEnd - index)
        continue
      }

      if (line[index] === '<' && /^<img\b/i.test(line.slice(index))) {
        const tagEnd = findHtmlTagEnd(line, index)
        if (tagEnd > 0) {
          const tag = line.slice(index, tagEnd)
          const src = /\bsrc\s*=\s*(["'])(.*?)\1/i.exec(tag)
          if (src?.index !== undefined) {
            const valueOffset = src.index + src[0].lastIndexOf(src[2]!)
            references.push({
              path: src[2]!,
              pathFrom: offset + index + valueOffset,
              pathTo: offset + index + valueOffset + src[2]!.length,
              wholeFrom: offset + index,
              wholeTo: offset + tagEnd,
            })
          }
          index = tagEnd
          continue
        }
      }

      const image = parseInlineMarkdownImage(line, index)
      if (image) {
        references.push({
          path: line.slice(image.pathFrom, image.pathTo),
          pathFrom: offset + image.pathFrom,
          pathTo: offset + image.pathTo,
          wholeFrom: offset + index,
          wholeTo: offset + image.wholeTo,
        })
        index = image.wholeTo
        continue
      }
      index += 1
    }
    offset = newlineIndex < 0 ? markdown.length : newlineIndex + 1
  }
  return references
}

export function rewriteMarkdownImagePaths(markdown: string, rewrite: (path: string) => string): string {
  const edits = findMarkdownImageReferences(markdown)
    .map((reference) => ({ from: reference.pathFrom, to: reference.pathTo, oldPath: reference.path, insert: rewrite(reference.path) }))
    .filter((edit) => edit.insert !== edit.oldPath)
  return edits.sort((left, right) => right.from - left.from)
    .reduce((current, edit) => `${current.slice(0, edit.from)}${edit.insert}${current.slice(edit.to)}`, markdown)
}

export function replaceMarkdownImagePaths(markdown: string, oldPath: string, newPath: string): string {
  return rewriteMarkdownImagePaths(markdown, (path) => path === oldPath ? newPath : path)
}

export function replaceMarkdownImagePathPrefix(markdown: string, oldPrefix: string, newPrefix: string): string {
  return rewriteMarkdownImagePaths(markdown, (path) => path.startsWith(oldPrefix) ? `${newPrefix}${path.slice(oldPrefix.length)}` : path)
}

export function removeMarkdownImageReferences(markdown: string, markdownPath: string): string {
  const ranges = findMarkdownImageReferences(markdown)
    .filter((reference) => reference.path === markdownPath)
    .map((reference) => {
      const lineStart = markdown.lastIndexOf('\n', reference.wholeFrom - 1) + 1
      const nextNewline = markdown.indexOf('\n', reference.wholeTo)
      const lineEnd = nextNewline < 0 ? markdown.length : nextNewline
      if (!markdown.slice(lineStart, reference.wholeFrom).trim() && !markdown.slice(reference.wholeTo, lineEnd).trim()) {
        return { from: lineStart, to: nextNewline < 0 ? lineEnd : lineEnd + 1 }
      }
      return { from: reference.wholeFrom, to: reference.wholeTo }
    })
  return ranges.sort((left, right) => right.from - left.from)
    .reduce((current, range) => `${current.slice(0, range.from)}${current.slice(range.to)}`, markdown)
}

export function createMarkdownAssetReplacements(
  oldPath: string,
  newPath: string,
  oldFilename?: string,
  newFilename?: string,
): MarkdownTextReplacement[] {
  const replacements: MarkdownTextReplacement[] = []
  if (oldFilename && newFilename) {
    const oldImage = `![${oldFilename}](${oldPath})`
    const newImage = `![${newFilename}](${newPath})`
    if (oldImage !== newImage) replacements.push({ oldText: oldImage, newText: newImage })
  }
  if (oldPath !== newPath) replacements.push({ oldText: oldPath, newText: newPath })
  return replacements
}

export function applyMarkdownTextReplacements(markdown: string, replacements: MarkdownTextReplacement[]): string {
  return replacements.reduce(
    (current, replacement) => replacement.oldText ? current.split(replacement.oldText).join(replacement.newText) : current,
    markdown,
  )
}
