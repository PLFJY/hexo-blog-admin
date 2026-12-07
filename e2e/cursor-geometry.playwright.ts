import { expect, test, type Page } from '@playwright/test'

async function settleAtEnd(page: Page) {
  // Lazy images can extend the document after the first scroll.
  for (let pass = 0; pass < 3; pass += 1) {
    await page.evaluate(() => { window.__editorView.scrollDOM.scrollTop = 1e7 })
    await page.waitForTimeout(120)
  }
}

async function inspectParagraph(page: Page, needle: string) {
  return page.evaluate((needle) => {
    const view = window.__editorView
    const position = view.state.doc.toString().indexOf(needle)
    if (position < 0) throw new Error(`Missing paragraph: ${needle}`)
    const line = view.state.doc.lineAt(position)
    const dom = view.domAtPos(line.from).node
    const element = (dom instanceof Element ? dom : dom.parentElement)!.closest<HTMLElement>('.cm-line')!
    const bounds = view.scrollDOM.getBoundingClientRect()
    const rect = element.getBoundingClientRect()
    const block = view.lineBlockAt(line.from)
    const gutter = [...view.dom.querySelectorAll<HTMLElement>('.cm-lineNumbers .cm-gutterElement')]
      .find((row) => row.textContent === String(line.number))
    const points: Array<{ expected: number; x: number; y: number }> = []
    const mismatches: Array<{ expected: number; actual: number | null }> = []
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let node: Node | null
    while ((node = walker.nextNode())) {
      for (let index = 0; index < node.textContent!.length; index += 1) {
        const range = document.createRange()
        range.setStart(node, index)
        range.setEnd(node, index + 1)
        const char = range.getBoundingClientRect()
        if (char.width < 1 || char.top < bounds.top || char.bottom > bounds.bottom) continue
        const expected = view.posAtDOM(node, index)
        const x = char.left + char.width * 0.2
        const y = (char.top + char.bottom) / 2
        const actual = view.posAtCoords({ x, y })
        if (actual !== expected) mismatches.push({ expected, actual })
        points.push({ expected, x, y })
      }
    }
    const codePoint = points.find((point) => view.state.doc.sliceString(point.expected, point.expected + 13) === 'Mail.ReadWrite')
    return {
      count: points.length,
      mismatches,
      topError: rect.top - (view.documentTop + block.top),
      heightError: rect.height - block.height,
      gutterError: gutter ? gutter.getBoundingClientRect().top - rect.top : null,
      paragraphStyled: element.classList.contains('cm-draftly-paragraph-start'),
      point: codePoint ?? points[Math.floor(points.length / 2)],
    }
  }, needle)
}

async function checkAndClick(page: Page, needle: string, code = false) {
  const diagnostics = await inspectParagraph(page, needle)
  expect(diagnostics.count).toBeGreaterThan(8)
  expect(diagnostics.mismatches).toEqual([])
  expect(Math.abs(diagnostics.topError)).toBeLessThan(1)
  expect(Math.abs(diagnostics.heightError)).toBeLessThan(1)
  expect(diagnostics.gutterError).not.toBeNull()
  expect(Math.abs(diagnostics.gutterError!)).toBeLessThan(1)
  if (code) expect(diagnostics.paragraphStyled).toBe(true)
  const point = diagnostics.point!
  await page.mouse.click(point.x, point.y)
  await expect.poll(() => page.evaluate(() => window.__editorView.state.selection.main.head)).toBe(point.expected)
  await page.waitForTimeout(100)
  expect(await page.evaluate(() => window.__editorView.state.selection.main.head)).toBe(point.expected)
  const caretError = await page.evaluate(() => {
    const view = window.__editorView
    const position = view.state.selection.main.head
    const dom = view.domAtPos(position)
    const range = document.createRange()
    range.setStart(dom.node, dom.offset)
    range.collapse(true)
    const rect = range.getBoundingClientRect()
    const caret = view.coordsAtPos(position)!
    return { x: caret.left - rect.left, y: caret.top - rect.top }
  })
  expect(Math.abs(caretError.x)).toBeLessThan(1)
  expect(Math.abs(caretError.y)).toBeLessThan(4)
  expect(await page.evaluate(() => window.__editorView.state.doc.toString())).toBe(await page.evaluate(() => window.__editorSource))
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('language', 'en'))
  await page.route('**/assets.example.test/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 80))
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><rect width="1200" height="600" fill="#ddd"/></svg>' })
  })
})

test('Thunderbird wrapped inline code keeps DOM, HeightMap, gutter and native clicks aligned through the drawer motion', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 850 })
  await page.goto('/e2e/fixtures/cursor-geometry.html')
  await page.waitForFunction(() => window.__editorView)
  await page.evaluate(() => { window.__originalEditorView = window.__editorView })
  const needle = '从技术层面看'
  await settleAtEnd(page)
  await checkAndClick(page, needle, true)
  for (const action of ['Properties', 'Close side panel']) {
    await page.getByRole('button', { name: action, exact: true }).click()
    await page.waitForTimeout(400)
    await settleAtEnd(page)
    await checkAndClick(page, needle, true)
  }
  for (const mode of ['Source', 'Split View', 'Preview', 'Live Preview']) {
    await page.getByRole('tab', { name: mode, exact: true }).click()
  }
  await settleAtEnd(page)
  await checkAndClick(page, needle, true)
  expect(await page.evaluate(() => window.__editorView === window.__originalEditorView)).toBe(true)
  await page.keyboard.insertText('geometry')
  await expect.poll(() => page.evaluate(() => window.__editorView.state.doc.toString().includes('geometry'))).toBe(true)
  await page.keyboard.press('Control+z')
  await expect.poll(() => page.evaluate(() => window.__editorView.state.doc.toString() === window.__editorSource)).toBe(true)
  await page.keyboard.press('Control+y')
  await expect.poll(() => page.evaluate(() => window.__editorView.state.doc.toString().includes('geometry'))).toBe(true)
})

test('Natsumi HTML player and loaded images keep the following editable text aligned', async ({ page }) => {
  await page.route('**/natsumi-browser/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 150))
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="450"><rect width="1200" height="450" fill="#ddd"/></svg>' })
  })
  await page.setViewportSize({ width: 1200, height: 850 })
  await page.goto('/e2e/fixtures/cursor-geometry.html?natsumi')
  await page.waitForFunction(() => window.__editorView)
  await settleAtEnd(page)
  await expect.poll(() => page.locator('.cm-hexo-html-block-preview img').first().evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true)
  await settleAtEnd(page)
  await checkAndClick(page, '这个是一个')
})
