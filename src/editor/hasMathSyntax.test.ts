import { describe, expect, it } from 'vitest'
import { hasMathSyntax } from './hasMathSyntax'

describe('hasMathSyntax', () => {
  const cases: [string, boolean][] = [
    ['$E = mc^2$', true],
    ['$$\n\\int_0^1 x^2 \\, dx\n$$', true],
    ['\\(x + y\\)', true],
    ['\\[x + y\\]', true],
    ['`$not math$`', false],
    ['```math\n$not math$\n```', false],
    ['\\$5 is literal text', false],
  ]

  it.each(cases)('detects supported delimiters in %s', (source, expected) => {
    expect(hasMathSyntax(source)).toBe(expected)
  })
})
