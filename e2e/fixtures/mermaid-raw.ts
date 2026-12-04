import mermaid from 'mermaid'

let renderId = 0

declare global {
  interface Window {
    __renderRawMermaid: (source: string, theme: 'default' | 'dark') => Promise<string>
  }
}

window.__renderRawMermaid = async (source, theme) => {
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false, theme, suppressErrorRendering: true })
  const id = `raw-mermaid-${++renderId}`
  const container = document.createElement('div')
  container.style.position = 'absolute'
  container.style.left = '-100000px'
  document.body.appendChild(container)
  try {
    return (await mermaid.render(id, source, container)).svg
  } finally {
    container.remove()
    document.getElementById(id)?.remove()
  }
}
