const displayMathPattern = /(^|[^\\])\$\$[\s\S]+?\$\$/m
const inlineMathPattern = /(^|[^\\])\$(?!\$|\s)(?:\\.|[^$\n])+?\$(?!\$)/m
const latexMathPattern = /\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]/m

function stripCode(source: string) {
  let fence: { character: '`' | '~'; length: number } | undefined
  const lines = source.split(/\r\n|\r|\n/u).map((line) => {
    if (fence) {
      const closing = /^ {0,3}(`+|~+)[\t ]*$/u.exec(line)?.[1]
      if (closing && closing[0] === fence.character && closing.length >= fence.length) fence = undefined
      return ''
    }

    const opening = /^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1]
    if (opening) {
      fence = { character: opening[0] as '`' | '~', length: opening.length }
      return ''
    }
    return line
  })

  return lines.join('\n').replace(/(`+)[\s\S]*?\1/gu, '')
}

export function hasMathSyntax(source: string) {
  const withoutCode = stripCode(source)
  return displayMathPattern.test(withoutCode)
    || inlineMathPattern.test(withoutCode)
    || latexMathPattern.test(withoutCode)
}
