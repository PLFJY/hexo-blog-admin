import { sanitizeMermaidSvg } from './markdownSanitizer'

export type MermaidFailureKind = 'syntax' | 'render'
export type MermaidFailure = { kind: MermaidFailureKind; message: string }
export type MermaidTheme = 'default' | 'dark'

type MermaidModule = typeof import('mermaid').default
type MermaidRenderResult = { svg: string; failure?: MermaidFailure }

let mermaidPromise: Promise<MermaidModule> | undefined
let queue: Promise<unknown> = Promise.resolve()
let nextId = 0
const cache = new Map<string, MermaidRenderResult>()

const getMermaid = () => {
  mermaidPromise ??= import('mermaid').then((module) => module.default)
  return mermaidPromise
}

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = queue.then(operation, operation)
  queue = result.then(() => undefined, () => undefined)
  return result
}

function cacheKey(source: string, theme: MermaidTheme) {
  return `${theme}:${source}`
}

function storeCache(key: string, value: MermaidRenderResult) {
  cache.delete(key)
  cache.set(key, value)
  if (cache.size > 50) {
    const oldest = cache.keys().next().value
    if (oldest) cache.delete(oldest)
  }
}

async function withMermaid<T>(theme: MermaidTheme, run: (mermaid: MermaidModule) => Promise<T>) {
  return serialize(async () => {
    const mermaid = await getMermaid()
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme,
      suppressErrorRendering: true,
    } satisfies Parameters<typeof mermaid.initialize>[0] & { suppressErrorRendering: boolean })
    return run(mermaid)
  })
}

export function validateAndRenderMermaid(source: string, theme: MermaidTheme = 'default'): Promise<MermaidRenderResult> {
  const key = cacheKey(source, theme)
  const cached = cache.get(key)
  if (cached) return Promise.resolve(cached)

  return withMermaid(theme, async (mermaid) => {
    let parsed: boolean
    try {
      parsed = Boolean(await mermaid.parse(source, { suppressErrors: true }))
    } catch (error) {
      const result = { svg: '', failure: { kind: 'syntax' as const, message: error instanceof Error ? error.message : 'Mermaid syntax error' } }
      storeCache(key, result)
      return result
    }
    if (!parsed) {
      const result = { svg: '', failure: { kind: 'syntax' as const, message: 'Mermaid syntax error' } }
      storeCache(key, result)
      return result
    }

    try {
      const id = `hba-mermaid-${++nextId}`
      const container = document.createElement('div')
      container.setAttribute('aria-hidden', 'true')
      container.style.position = 'absolute'
      container.style.left = '-100000px'
      document.body.appendChild(container)
      let result: Awaited<ReturnType<typeof mermaid.render>>
      try {
        result = await mermaid.render(id, source, container)
      } finally {
        container.remove()
        document.getElementById(id)?.remove()
      }
      const rendered = { svg: sanitizeMermaidSvg(result.svg) }
      storeCache(key, rendered)
      return rendered
    } catch (error) {
      const result = { svg: '', failure: { kind: 'render' as const, message: error instanceof Error ? error.message : 'Mermaid render failed' } }
      storeCache(key, result)
      return result
    }
  })
}

export function validateMermaidSyntax(source: string, theme: MermaidTheme = 'default'): Promise<MermaidFailure | undefined> {
  return withMermaid(theme, async (mermaid) => {
    try {
      const valid = await mermaid.parse(source, { suppressErrors: true })
      return valid ? undefined : { kind: 'syntax', message: 'Mermaid syntax error' }
    } catch (error) {
      return { kind: 'syntax', message: error instanceof Error ? error.message : 'Mermaid syntax error' }
    }
  })
}
