import { sanitizeMermaidSvg } from './markdownSanitizer'

export type MermaidFailureKind = 'syntax' | 'render'
export type MermaidFailure = { kind: MermaidFailureKind; message: string }
export type MermaidTheme = 'default' | 'dark'

type MermaidModule = typeof import('mermaid').default
type MermaidRenderResult = { svg: string; failure?: MermaidFailure }

let mermaidPromise: Promise<MermaidModule> | undefined
let queue: Promise<unknown> = Promise.resolve()
let nextRenderId = 0
let nextInstanceId = 0
const cache = new Map<string, MermaidRenderResult>()
const inFlight = new Map<string, Promise<MermaidRenderResult>>()

const getMermaid = () => {
  mermaidPromise ??= import('mermaid')
    .then((module) => module.default)
    .catch((error: unknown) => {
      mermaidPromise = undefined
      throw error
    })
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
      htmlLabels: false,
      theme,
      suppressErrorRendering: true,
    } satisfies Parameters<typeof mermaid.initialize>[0] & { suppressErrorRendering: boolean })
    return run(mermaid)
  })
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function namespaceMermaidSvg(svg: string, namespace: string) {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = parsed.documentElement
  if (root.localName !== 'svg' || parsed.querySelector('parsererror')) return svg

  const elements = [root, ...Array.from(root.querySelectorAll('*'))]
  const idMap = new Map<string, string>()
  for (const element of elements) {
    const id = element.getAttribute('id')
    if (id) idMap.set(id, `${id}-${namespace}`)
  }
  if (idMap.size === 0) return svg

  const rewriteLocalReferences = (value: string) => {
    let rewritten = value.replace(/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g, (match, quote: string, id: string) => {
      const replacement = idMap.get(id)
      return replacement ? `url(${quote}#${replacement}${quote})` : match
    })
    if (rewritten.startsWith('#')) rewritten = `#${idMap.get(rewritten.slice(1)) ?? rewritten.slice(1)}`
    return rewritten
  }

  for (const element of elements) {
    for (const attribute of Array.from(element.attributes)) {
      const { name, value } = attribute
      if (name === 'id') {
        const replacement = idMap.get(value)
        if (replacement) element.setAttribute(name, replacement)
      } else if (name === 'aria-labelledby' || name === 'aria-describedby' || name === 'aria-owns') {
        element.setAttribute(name, value.split(/\s+/).map((id) => idMap.get(id) ?? id).join(' '))
      } else {
        const rewritten = rewriteLocalReferences(value)
        if (rewritten !== value) element.setAttribute(name, rewritten)
      }
    }

    if (element.localName === 'style' && element.textContent) {
      let styleText = element.textContent
      for (const [id, replacement] of idMap) {
        styleText = styleText.replace(new RegExp(`#${escapeRegExp(id)}(?![\\w-])`, 'g'), `#${replacement}`)
      }
      element.textContent = styleText
    }
  }

  return new XMLSerializer().serializeToString(root)
}

function instantiateResult(result: MermaidRenderResult): MermaidRenderResult {
  if (!result.svg) return result
  return { ...result, svg: namespaceMermaidSvg(result.svg, `instance-${++nextInstanceId}`) }
}

export function validateAndRenderMermaid(source: string, theme: MermaidTheme = 'default'): Promise<MermaidRenderResult> {
  const key = cacheKey(source, theme)
  const cached = cache.get(key)
  if (cached) return Promise.resolve(instantiateResult(cached))
  const active = inFlight.get(key)
  if (active) return active.then(instantiateResult)

  const render = withMermaid(theme, async (mermaid) => {
    let parsed: boolean
    try {
      parsed = Boolean(await mermaid.parse(source, { suppressErrors: true }))
    } catch (error) {
      const result = { svg: '', failure: { kind: 'syntax' as const, message: error instanceof Error ? error.message : 'Mermaid syntax error' } }
      return result
    }
    if (!parsed) {
      const result = { svg: '', failure: { kind: 'syntax' as const, message: 'Mermaid syntax error' } }
      storeCache(key, result)
      return result
    }

    try {
      const id = `hba-mermaid-render-${++nextRenderId}`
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
      return result
    }
  }).finally(() => {
    if (inFlight.get(key) === render) inFlight.delete(key)
  })
  inFlight.set(key, render)
  return render.then(instantiateResult)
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
