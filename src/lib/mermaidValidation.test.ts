// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'

vi.mock('./mermaidService', () => ({
  validateAndRenderMermaid: async (source: string) => source.includes('not a diagram')
    ? { svg: '', failure: { kind: 'syntax', message: 'invalid diagram' } }
    : { svg: '<svg></svg>' },
}))
import { validateMermaidMarkdown } from './mermaidValidation'

describe('Mermaid document validation', () => {
  it('recognizes tilde fences and nested quote/list blocks with source lines', async () => {
    expect(await validateMermaidMarkdown('> ~~~mermaid\n> graph TD; A-->B;\n> ~~~')).toEqual([])
    const errors = await validateMermaidMarkdown('1. item\n\n   ```mermaid\n   not a diagram\n   ```')
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({ kind: 'syntax', line: 3 })
  })

  it('ignores Mermaid examples fenced as ordinary code', async () => {
    const markdown = '````markdown\n```mermaid\nnot a diagram\n```\n````'
    expect(await validateMermaidMarkdown(markdown)).toEqual([])
  })
})
