import { validateAndRenderMermaid, type MermaidFailureKind } from './mermaidService'

export type MermaidRenderError = {
  index: number
  line?: number
  message: string
  kind: MermaidFailureKind
}

export async function validateMermaidMarkdown(markdown: string): Promise<MermaidRenderError[]> {
  const MarkdownIt = (await import('markdown-it')).default
  const parser = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false })
  const tokens = parser.parse(markdown, {})
  const blocks = tokens.filter((token) =>
    token.type === 'fence' && token.info.trim().split(/\s+/)[0]?.toLowerCase() === 'mermaid',
  )
  const errors: MermaidRenderError[] = []

  for (const [index, block] of blocks.entries()) {
    if (!block.content.trim()) continue
    const result = await validateAndRenderMermaid(block.content)
    if (result.failure) {
      errors.push({ index, line: block.map ? block.map[0] + 1 : undefined, ...result.failure })
    }
  }
  return errors
}
