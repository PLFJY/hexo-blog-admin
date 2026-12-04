export type MermaidRenderError = {
  index: number
  line?: number
  message: string
}

const likelyMermaidFence = /^ {0,3}(?:`{3,}|~{3,})[ \t]*mermaid(?:[ \t]|$)/im

export async function validateMermaidMarkdown(markdown: string): Promise<MermaidRenderError[]> {
  if (!likelyMermaidFence.test(markdown)) return []

  const [MarkdownIt, mermaidModule] = await Promise.all([
    import('markdown-it').then((module) => module.default),
    import('mermaid').then((module) => module.default),
  ])
  const tokens = new MarkdownIt({ html: true, linkify: true, typographer: false, breaks: false }).parse(markdown, {})
  const blocks = tokens.flatMap((token, index) => {
    if (token.type !== 'fence' || token.info.trim().split(/\s+/)[0]?.toLowerCase() !== 'mermaid') return []
    return [{ index, source: token.content, line: token.map ? token.map[0] + 1 : undefined }]
  })
  if (blocks.length === 0) return []

  const mermaid = mermaidModule
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'default',
    suppressErrorRendering: true,
  })

  const errors: MermaidRenderError[] = []
  for (const [index, block] of blocks.entries()) {
    if (!block.source.trim()) continue
    try {
      const valid = await mermaid.parse(block.source, { suppressErrors: true })
      if (!valid) errors.push({ index, line: block.line, message: 'Mermaid 语法错误' })
    } catch (error) {
      errors.push({
        index,
        line: block.line,
        message: error instanceof Error ? error.message : 'Mermaid 语法错误',
      })
    }
  }
  return errors
}
