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
  const flowchart = await render(page, 'flowchart TD\n  A[开始写作] -->|已完成| B[Save safely]', 'flowchart')
  expect(flowchart.failure).toBeNull()

  const labels = page.locator('[data-slot="flowchart"] svg text')
  await expect(labels.filter({ hasText: '开始写作' })).toBeVisible()
  await expect(labels.filter({ hasText: '已完成' })).toBeVisible()
  await expect(labels.filter({ hasText: 'Save safely' })).toBeVisible()
  expect(await labels.filter({ hasText: '开始写作' }).evaluate((element) => (element as SVGGraphicsElement).getBBox().width)).toBeGreaterThan(0)

  const sequence = await render(page, 'sequenceDiagram\n  participant A as 编辑器\n  participant B as Preview\n  A->>B: Markdown stays intact', 'sequence')
  expect(sequence.failure).toBeNull()
  await expect(page.locator('[data-slot="sequence"] svg text').filter({ hasText: 'Markdown stays intact' })).toBeVisible()

  await render(page, 'flowchart TD\n  A["<img src=x onerror=alert(1)>"] --> B[Done]', 'unsafe-label')
  const unsafe = page.locator('[data-slot="unsafe-label"] svg')
  await expect(unsafe.locator('img, script, foreignObject, [onerror]')).toHaveCount(0)
})

test('keeps raw Mermaid labels visible after SVG sanitizing in light and dark themes', async ({ page }) => {
  const source = 'flowchart TD\n  A["Line one<br/>Line two"] -->|完成| B[保存成功]'
  const rawSvg = await page.evaluate((diagram) => window.__renderRawMermaid(diagram, 'default'), source)
  const rendered = await render(page, source, 'multiline')
  expect(rendered.failure).toBeNull()

  const comparison = await page.evaluate(({ rawSvg, cleanSvg }) => {
    const read = (svg: string) => {
      const wrapper = document.createElement('div')
      wrapper.innerHTML = svg
      const root = wrapper.querySelector('svg')
      const texts = [...(root?.querySelectorAll('text') ?? [])]
      return {
        text: texts.map((node) => node.textContent ?? '').join(' '),
        foreignObjects: root?.querySelectorAll('foreignObject').length ?? 0,
      }
    }
    return { raw: read(rawSvg), clean: read(cleanSvg) }
  }, { rawSvg, cleanSvg: rendered.svg })
  expect(comparison.raw.text).toContain('Line one')
  expect(comparison.raw.text).toContain('Line two')
  expect(comparison.raw.text).toContain('完成')
  expect(comparison.clean.text).toContain('Line one')
  expect(comparison.clean.text).toContain('Line two')
  expect(comparison.clean.text).toContain('保存成功')
  expect(comparison.raw.foreignObjects).toBe(0)
  expect(comparison.clean.foreignObjects).toBe(0)
  await expect(page.locator('[data-slot="multiline"] svg text').filter({ hasText: 'Line one' })).toBeVisible()

  const dark = await render(page, 'sequenceDiagram\n  participant A as 编辑器\n  participant B as Preview\n  A->>B: 保存成功', 'dark-sequence', 'dark')
  expect(dark.failure).toBeNull()
  const darkLabel = page.locator('[data-slot="dark-sequence"] svg text').filter({ hasText: '保存成功' })
  await expect(darkLabel).toBeVisible()
  expect(await darkLabel.evaluate((element) => {
    const graphics = element as SVGGraphicsElement
    const style = getComputedStyle(element)
    return graphics.getBBox().width > 0 && style.visibility !== 'hidden' && style.opacity !== '0'
  })).toBe(true)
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
