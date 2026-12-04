import { expect, test } from '@playwright/test'

async function render(page: import('@playwright/test').Page, source: string, slot: string, theme: 'default' | 'dark' = 'default') {
  return page.evaluate(async ({ source, slot, theme }) => {
    const { validateAndRenderMermaid } = await import('/src/lib/mermaidService.ts')
    const result = await validateAndRenderMermaid(source, theme)
    const container = document.createElement('section')
    container.dataset.slot = slot
    container.innerHTML = result.svg
    document.querySelector('#diagrams')?.append(container)
    return { failure: result.failure ?? null, svg: result.svg }
  }, { source, slot, theme })
}

test.beforeEach(async ({ page }) => {
  await page.goto('/e2e/fixtures/mermaid.html')
})

test('renders visible flowchart and sequence labels with strict HTML handling', async ({ page }) => {
  const flowchart = await render(page, 'flowchart TD\n  A[开始写作] --> B[Save safely]', 'flowchart')
  expect(flowchart.failure).toBeNull()

  const labels = page.locator('[data-slot="flowchart"] svg text')
  await expect(labels.filter({ hasText: '开始写作' })).toBeVisible()
  await expect(labels.filter({ hasText: 'Save safely' })).toBeVisible()
  expect(await labels.filter({ hasText: '开始写作' }).evaluate((element) => (element as SVGGraphicsElement).getBBox().width)).toBeGreaterThan(0)

  const sequence = await render(page, 'sequenceDiagram\n  participant A as 编辑器\n  participant B as Preview\n  A->>B: Markdown stays intact', 'sequence')
  expect(sequence.failure).toBeNull()
  await expect(page.locator('[data-slot="sequence"] svg text').filter({ hasText: 'Markdown stays intact' })).toBeVisible()

  await render(page, 'flowchart TD\n  A["<img src=x onerror=alert(1)>"] --> B[Done]', 'unsafe-label')
  const unsafe = page.locator('[data-slot="unsafe-label"] svg')
  await expect(unsafe.locator('img, script, foreignObject, [onerror]')).toHaveCount(0)
})

test('reuses cached output without duplicate SVG ids or broken references', async ({ page }) => {
  const source = 'flowchart LR\n  A[Open] --> B[Write] --> C[Save]'
  expect((await render(page, source, 'first')).failure).toBeNull()
  expect((await render(page, source, 'second')).failure).toBeNull()

  const result = await page.evaluate(() => {
    const roots = [...document.querySelectorAll<SVGSVGElement>('[data-slot] svg')]
    const ids = roots.map((root) => [...root.querySelectorAll<HTMLElement>('[id]')].map((element) => element.id))
    const referencesResolve = roots.every((root) => {
      const references = [...root.querySelectorAll('*')].flatMap((element) =>
        [...element.attributes].flatMap(({ name, value }) => {
          const urlReferences = [...value.matchAll(/url\(\s*["']?#([^\s)"']+)/g)].map((match) => match[1])
          const hrefReference = (name === 'href' || name.endsWith(':href')) && value.startsWith('#') ? [value.slice(1)] : []
          const ariaReferences = ['aria-labelledby', 'aria-describedby', 'aria-owns'].includes(name) ? value.split(/\s+/) : []
          return [...urlReferences, ...hrefReference, ...ariaReferences]
        }),
      )
      return references.every((id) => root.querySelector(`#${CSS.escape(id)}`))
    })
    return { ids, referencesResolve }
  })

  expect(result.ids[0].length).toBeGreaterThan(0)
  expect(result.ids[1].length).toBeGreaterThan(0)
  expect(result.ids[0].some((id) => result.ids[1].includes(id))).toBe(false)
  expect(result.referencesResolve).toBe(true)
})
