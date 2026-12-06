import { expect, test } from '@playwright/test'
import type { EditorView } from '@codemirror/view'
import type { Page } from '@playwright/test'

declare global {
  interface Window {
    __editorView: EditorView
    __originalEditorView: EditorView
    __editorSource: string
    __htmlBlockRanges: Array<{ from: number; to: number }>
    __setEditorMode: (mode: 'live' | 'source' | 'split' | 'preview', theme: 'light' | 'dark') => void
  }
}

type LayoutDiagnostics = {
  selectionLine: number
  selectionAnchor: number
  selectionHead: number
  topGutterLine: number | null
  scrollTop: number
  contentHeight: number
  widgetTop: number | null
  widgetBottom: number | null
  viewportTop: number
  viewportBottom: number
  followingTextTop: number | null
  hiddenLines: number
  imageLoaded: boolean
  onclickAttributes: number
  svgCount: number
  widgetHeight: number | null
  heightMapHeight: number | null
  heightMapFromLine: number | null
  heightMapToLine: number | null
  documentTop: number
}

const imageRequests = new WeakMap<Page, { article: number; delayed: number }>()

async function inspect(page: import('@playwright/test').Page): Promise<LayoutDiagnostics> {
  return page.evaluate(() => {
    const view = window.__editorView
    const scroller = view.scrollDOM
    const viewport = scroller.getBoundingClientRect()
    const gutters = view.dom.querySelector<HTMLElement>('.cm-gutters')?.getBoundingClientRect()
    const row = gutters
      ? [...view.dom.querySelectorAll<HTMLElement>('.cm-gutterElement')].find((candidate) => {
          const rect = candidate.getBoundingClientRect()
          return rect.bottom > viewport.top && rect.top < viewport.bottom
        })
      : null
    const widget = view.dom.querySelector<HTMLElement>('.cm-hexo-html-block-preview')
    const widgetRect = widget?.getBoundingClientRect()
    const afterText = window.__editorSource.indexOf('这个是一个')
    const followingCoords = afterText >= 0 ? view.coordsAtPos(afterText) : null
    const firstBlock = window.__htmlBlockRanges[0]
    const heightMap = firstBlock ? view.lineBlockAt(firstBlock.from) : null
    return {
      selectionLine: view.state.doc.lineAt(view.state.selection.main.head).number,
      selectionAnchor: view.state.selection.main.anchor,
      selectionHead: view.state.selection.main.head,
      topGutterLine: row?.textContent ? Number(row.textContent) : null,
      scrollTop: scroller.scrollTop,
      contentHeight: view.contentHeight,
      widgetTop: widgetRect?.top ?? null,
      widgetBottom: widgetRect?.bottom ?? null,
      viewportTop: viewport.top,
      viewportBottom: viewport.bottom,
      followingTextTop: followingCoords?.top ?? null,
      hiddenLines: view.dom.querySelectorAll('.cm-draftly-hidden-line').length,
      imageLoaded: Boolean(widget?.querySelector('img')?.complete && widget.querySelector('img')?.naturalWidth),
      onclickAttributes: widget?.querySelectorAll('[onclick]').length ?? 0,
      svgCount: widget?.querySelectorAll('svg').length ?? 0,
      widgetHeight: widgetRect?.height ?? null,
      heightMapHeight: heightMap?.height ?? null,
      heightMapFromLine: heightMap ? view.state.doc.lineAt(heightMap.from).number : null,
      heightMapToLine: heightMap ? view.state.doc.lineAt(heightMap.to).number : null,
      documentTop: view.documentTop,
    }
  })
}

test.beforeEach(async ({ page }) => {
  const counts = { article: 0, delayed: 0 }
  imageRequests.set(page, counts)
  await page.route('**/natsumi-browser/**', async (route) => {
    counts.article += 1
    if (route.request().url().endsWith('firefox-kit-startup.svg')) await new Promise((resolve) => setTimeout(resolve, 450))
    await route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="#dcecff"/><circle cx="800" cy="450" r="250" fill="#356ac3"/></svg>',
    })
  })
  await page.route('**/delayed.svg', async (route) => {
    counts.delayed += 1
    await route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900"><rect width="1200" height="900" fill="#e7f5e9"/></svg>',
    })
  })
  await page.route('**/broken.svg', (route) => route.fulfill({ status: 404, body: 'missing' }))
  await page.goto('/e2e/fixtures/html-layout.html')
})

test('scrolling past the real multi-line Firefox Kit block preserves the offscreen selection and line geometry', async ({ page }) => {
  const before = await page.evaluate(() => {
    const view = window.__editorView
    const position = view.state.doc.line(14).from + 2
    view.dispatch({ selection: { anchor: position } })
    view.scrollDOM.scrollTop = view.lineBlockAt(position).top
    view.requestMeasure()
    return { line: view.state.doc.lineAt(view.state.selection.main.head).number, selection: position, scrollTop: view.scrollDOM.scrollTop, source: view.state.doc.toString() }
  })
  expect(before.line).toBe(14)
  await page.waitForTimeout(150)
  const editor = page.locator('.cm-scroller')
  const bounds = await editor.boundingBox()
  expect(bounds).not.toBeNull()
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2)

  let current = await inspect(page)
  let previousScrollTop = current.scrollTop
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const widgetIsVisible = current.widgetTop !== null && current.widgetBottom !== null
      && current.widgetTop >= current.viewportTop && current.widgetBottom <= current.viewportBottom
    const followingTextIsVisible = current.followingTextTop !== null
      && current.followingTextTop >= current.viewportTop && current.followingTextTop + 8 < current.viewportBottom
    if (widgetIsVisible && followingTextIsVisible) break
    await page.mouse.wheel(0, 25)
    await page.waitForTimeout(80)
    current = await inspect(page)
    expect(current.selectionLine).toBe(14)
    expect(current.scrollTop).toBeGreaterThanOrEqual(previousScrollTop - 24)
    previousScrollTop = current.scrollTop
  }

  expect(current.selectionLine).toBe(14)
  expect(current.scrollTop).toBeGreaterThan(before.scrollTop + 150)
  expect(current.widgetTop).not.toBeNull()
  expect(current.widgetBottom).not.toBeNull()
  expect(current.widgetTop!).toBeGreaterThanOrEqual(current.viewportTop)
  expect(current.widgetBottom!).toBeLessThanOrEqual(current.viewportBottom)
  expect(current.topGutterLine).toBeGreaterThan(20)
  expect(current.hiddenLines).toBe(0)
  expect(Math.abs(current.followingTextTop! - current.widgetBottom!)).toBeLessThan(100)
  expect(current.onclickAttributes).toBe(0)
  expect(current.svgCount).toBeGreaterThan(0)
  const htmlBlockLines = await page.evaluate(() => {
    const firstBlock = window.__htmlBlockRanges[0]!
    const view = window.__editorView
    return { first: view.state.doc.lineAt(firstBlock.from).number, last: view.state.doc.lineAt(firstBlock.to).number }
  })
  expect(current.heightMapFromLine).toBe(htmlBlockLines.first)
  expect(current.heightMapToLine).toBeGreaterThanOrEqual(htmlBlockLines.last)

  const scrollBeforeImageLoad = current.scrollTop
  await expect.poll(async () => (await inspect(page)).imageLoaded).toBe(true)
  const afterImageLoad = await inspect(page)
  expect(afterImageLoad.selectionLine).toBe(14)
  expect(afterImageLoad.selectionAnchor).toBe(before.selection)
  expect(afterImageLoad.selectionHead).toBe(before.selection)
  expect(afterImageLoad.topGutterLine).toBeGreaterThan(20)
  expect(Math.abs(afterImageLoad.scrollTop - scrollBeforeImageLoad)).toBeLessThan(30)
  expect(Math.abs(afterImageLoad.widgetHeight! - afterImageLoad.heightMapHeight!)).toBeLessThan(2)
  expect(await page.evaluate(() => window.__editorView.state.doc.toString())).toBe(before.source)
  const requestsBeforeUnrelatedEdit = imageRequests.get(page)?.article
  await page.evaluate(() => {
    const view = window.__editorView
    view.dispatch({ changes: { from: view.state.doc.length, insert: '\nUnrelated text edit.' } })
  })
  await page.waitForTimeout(100)
  expect(imageRequests.get(page)?.article).toBe(requestsBeforeUnrelatedEdit)
  const sourceAfterUnrelatedEdit = `${before.source}\nUnrelated text edit.`
  expect(await page.evaluate(() => window.__editorView.state.doc.toString())).toBe(sourceAfterUnrelatedEdit)

  const expectedLine = await page.evaluate(() => window.__editorView.state.doc.lineAt(window.__editorSource.indexOf('这个是一个')).number)
  const clickPoint = await page.evaluate(() => {
    const coords = window.__editorView.coordsAtPos(window.__editorSource.indexOf('这个是一个') + 4)
    const x = (coords?.left ?? 80) + 4
    const y = (coords?.top ?? 0) + 4
    const gutterRows = [...window.__editorView.dom.querySelectorAll<HTMLElement>('.cm-lineNumbers .cm-gutterElement')]
    const gutter = gutterRows.find((row) => {
      const rect = row.getBoundingClientRect()
      return y >= rect.top && y < rect.bottom
    })
    return {
      x,
      y,
      hit: document.elementFromPoint(x, y)?.className ?? document.elementFromPoint(x, y)?.tagName ?? null,
      mappedLine: window.__editorView.posAtCoords({ x, y }) === null ? null : window.__editorView.state.doc.lineAt(window.__editorView.posAtCoords({ x, y })!).number,
      gutterLine: Number(gutter?.textContent ?? NaN),
    }
  })
  await page.mouse.click(clickPoint.x, clickPoint.y)
  expect(clickPoint.mappedLine).toBe(expectedLine)
  expect(clickPoint.gutterLine).toBe(expectedLine)
  await expect.poll(async () => page.evaluate(() => window.__editorView.state.doc.lineAt(window.__editorView.state.selection.main.head).number)).toBe(expectedLine)
  expect(await page.evaluate(() => window.__editorView.state.doc.toString())).toBe(sourceAfterUnrelatedEdit)

  const blankWidgetPoint = await page.evaluate(() => {
    const view = window.__editorView
    const host = view.dom.querySelector<HTMLElement>('.cm-hexo-html-block-preview')!
    const widgetContent = host.firstElementChild as HTMLElement
    const contentRect = widgetContent.getBoundingClientRect()
    const button = host.querySelector('button')!
    const buttonRect = button.getBoundingClientRect()
    const range = window.__htmlBlockRanges[0]!
    const x = contentRect.left + 12
    const y = buttonRect.top + buttonRect.height / 2
    const mappedPosition = view.posAtCoords({ x, y })
    return { x, y, hasBlankArea: x < buttonRect.left - 8, mappedLine: mappedPosition === null ? null : view.state.doc.lineAt(mappedPosition).number, firstLine: view.state.doc.lineAt(range.from).number, lastLine: view.state.doc.lineAt(range.to).number }
  })
  expect(blankWidgetPoint.hasBlankArea).toBe(true)
  expect(blankWidgetPoint.mappedLine).toBeGreaterThanOrEqual(blankWidgetPoint.firstLine)
  expect(blankWidgetPoint.mappedLine).toBeLessThanOrEqual(blankWidgetPoint.lastLine)
  await page.mouse.click(blankWidgetPoint.x, blankWidgetPoint.y)
  await expect.poll(async () => page.evaluate(() => window.__editorView.state.doc.lineAt(window.__editorView.state.selection.main.head).number)).toBeGreaterThanOrEqual(blankWidgetPoint.firstLine)
  const selectedBlockLine = await page.evaluate(() => window.__editorView.state.doc.lineAt(window.__editorView.state.selection.main.head).number)
  expect(selectedBlockLine).toBeLessThanOrEqual(blankWidgetPoint.lastLine)
  expect(await page.evaluate(() => window.__editorView.state.doc.toString())).toBe(sourceAfterUnrelatedEdit)
})

test('large async blocks, math, Mermaid and tables retain measured layout across resize and mode changes', async ({ page }) => {
  const original = await page.evaluate(() => {
    const view = window.__editorView
    const position = view.state.doc.line(14).from + 2
    view.dispatch({ selection: { anchor: position } })
    return { source: view.state.doc.toString(), selection: view.state.selection.main.head }
  })
  await expect.poll(() => page.evaluate(() => window.__htmlBlockRanges.length), { timeout: 4000 }).toBeGreaterThan(0)

  const scrollToMarker = async (marker: string) => {
    await page.evaluate((text) => {
      const view = window.__editorView
      const position = window.__editorSource.indexOf(text)
      view.scrollDOM.scrollTop = Math.max(0, view.lineBlockAt(position).top - 140)
      view.requestMeasure()
    }, marker)
    await page.waitForTimeout(160)
    expect(await page.evaluate(() => window.__editorView.state.doc.lineAt(window.__editorView.state.selection.main.head).number)).toBe(14)
  }

  await scrollToMarker('First delayed block widget.')
  await expect(page.locator('.cm-hexo-html-block-preview img[alt="Delayed image"]')).toHaveJSProperty('naturalWidth', 1200)
  expect(imageRequests.get(page)?.delayed).toBe(1)
  await scrollToMarker('Second block widget')
  await expect(page.locator('.cm-hexo-html-block-preview img[alt="Failed image"]')).toHaveJSProperty('complete', true)
  await scrollToMarker('graph TD')
  await expect(page.locator('.cm-hexo-mermaid--ready')).toBeVisible({ timeout: 15000 })
  await scrollToMarker('\\int_0^1')
  await expect(page.locator('.cm-draftly-math-rendered-block')).toBeVisible()
  await scrollToMarker('Row 20')
  await expect(page.locator('.cm-draftly-table-wrapper')).toBeVisible()

  const requestedTallScrollTop = await page.evaluate(() => {
    const view = window.__editorView
    const position = window.__editorSource.indexOf('Tall block starts here')
    view.scrollDOM.scrollTop = Math.max(0, view.lineBlockAt(position).top - 180)
    view.requestMeasure()
    return view.scrollDOM.scrollTop
  })
  await page.waitForTimeout(160)
  const settledTallLayout = await inspect(page)
  expect(Math.abs(settledTallLayout.scrollTop - requestedTallScrollTop)).toBeLessThan(30)
  const tallWidget = page.locator('.cm-hexo-html-block-preview').filter({ hasText: 'Tall block starts here' })
  const tallGeometry = await tallWidget.evaluate((widget) => ({
    height: widget.getBoundingClientRect().height,
    lineHeight: window.__editorView.lineBlockAt(window.__editorSource.indexOf('Tall block starts here')).height,
    viewportHeight: window.__editorView.scrollDOM.getBoundingClientRect().height,
    selectionLine: window.__editorView.state.doc.lineAt(window.__editorView.state.selection.main.head).number,
  }))
  expect(tallGeometry.height).toBeGreaterThan(tallGeometry.viewportHeight)
  expect(Math.abs(tallGeometry.height - tallGeometry.lineHeight)).toBeLessThan(2)
  expect(tallGeometry.selectionLine).toBe(14)

  const editorBounds = await page.locator('.cm-scroller').boundingBox()
  expect(editorBounds).not.toBeNull()
  await page.mouse.move(editorBounds!.x + editorBounds!.width / 2, editorBounds!.y + editorBounds!.height / 2)
  let previousTallScrollTop = settledTallLayout.scrollTop
  const inspectTallWidget = () => page.evaluate(() => {
    const view = window.__editorView
    const widget = Array.from(view.dom.querySelectorAll<HTMLElement>('.cm-hexo-html-block-preview'))
      .find((element) => element.textContent?.includes('Tall block starts here'))
    const rect = widget?.getBoundingClientRect()
    const viewport = view.scrollDOM.getBoundingClientRect()
    return {
      scrollTop: view.scrollDOM.scrollTop,
      selectionLine: view.state.doc.lineAt(view.state.selection.main.head).number,
      widgetBottom: rect?.bottom ?? null,
      viewportTop: viewport.top,
    }
  })
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const beforeWheel = await inspectTallWidget()
    if (beforeWheel.widgetBottom !== null && beforeWheel.widgetBottom < beforeWheel.viewportTop) break
    await page.mouse.wheel(0, 240)
    await page.waitForTimeout(24)
    const afterWheel = await inspectTallWidget()
    expect(afterWheel.selectionLine).toBe(14)
    expect(afterWheel.scrollTop).toBeGreaterThanOrEqual(previousTallScrollTop - 24)
    previousTallScrollTop = afterWheel.scrollTop
  }
  expect(await page.evaluate(() => window.__editorView.state.doc.toString())).toBe(original.source)

  await scrollToMarker('Second block widget')
  const secondHtmlBlock = page.locator('.cm-hexo-html-block-preview').filter({ hasText: 'Second block widget with a failed image.' })
  const beforeResize = await secondHtmlBlock.evaluate((element) => element.getBoundingClientRect().height)
  await page.setViewportSize({ width: 620, height: 720 })
  await page.waitForTimeout(150)
  const afterResize = await secondHtmlBlock.evaluate((element) => element.getBoundingClientRect().height)
  expect(afterResize).toBeLessThan(beforeResize)

  for (const [mode, theme] of [
    ['source', 'dark'],
    ['live', 'light'],
    ['split', 'dark'],
    ['preview', 'light'],
    ['live', 'dark'],
  ] as const) {
    await page.evaluate(([nextMode, nextTheme]) => window.__setEditorMode(nextMode, nextTheme), [mode, theme])
    await page.waitForTimeout(40)
  }

  const afterModes = await page.evaluate(() => ({
    source: window.__editorView.state.doc.toString(),
    selection: window.__editorView.state.selection.main.head,
    line: window.__editorView.state.doc.lineAt(window.__editorView.state.selection.main.head).number,
    sameView: window.__editorView === window.__originalEditorView,
  }))
  expect(afterModes.source).toBe(original.source)
  expect(afterModes.selection).toBe(original.selection)
  expect(afterModes.line).toBe(14)
  expect(afterModes.sameView).toBe(true)
})

test('the Draftly 3.0.1 baseline attaches HTMLBlock previews to a visible source line', async ({ page }) => {
  await page.goto('/e2e/fixtures/html-layout.html?baseline=1')
  await page.evaluate(() => {
    const view = window.__editorView
    const position = view.state.doc.line(14).from + 2
    view.dispatch({ selection: { anchor: position } })
    view.scrollDOM.scrollTop = view.lineBlockAt(position).top
  })

  const editor = page.locator('.cm-scroller')
  const bounds = await editor.boundingBox()
  expect(bounds).not.toBeNull()
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2)
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const positioned = await page.locator('.cm-draftly-html-preview').first().evaluate((widget) => {
      const viewport = widget.closest('.cm-scroller')!.getBoundingClientRect()
      const rect = widget.getBoundingClientRect()
      return rect.top >= viewport.top && rect.bottom <= viewport.bottom
    }).catch(() => false)
    if (positioned) break
    await page.mouse.wheel(0, 100)
    await page.waitForTimeout(60)
  }
  await expect.poll(async () => page.locator('.cm-draftly-html-preview img').first().evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true)

  const baseline = await page.locator('.cm-draftly-html-preview').first().evaluate((widget) => ({
    inlineLine: Boolean(widget.closest('.cm-line')),
    hiddenLines: document.querySelectorAll('.cm-draftly-hidden-line').length,
    widgetHeight: widget.getBoundingClientRect().height,
    selectionLine: window.__editorView.state.doc.lineAt(window.__editorView.state.selection.main.head).number,
    scrollTop: window.__editorView.scrollDOM.scrollTop,
    mappedFromLine: (() => {
      const view = window.__editorView
      const block = view.lineBlockAtHeight((widget.getBoundingClientRect().top + widget.getBoundingClientRect().height / 2) - view.documentTop)
      return view.state.doc.lineAt(block.from).number
    })(),
    mappedToLine: (() => {
      const view = window.__editorView
      const block = view.lineBlockAtHeight((widget.getBoundingClientRect().top + widget.getBoundingClientRect().height / 2) - view.documentTop)
      return view.state.doc.lineAt(block.to).number
    })(),
    sourceRange: (() => {
      const view = window.__editorView
      const from = window.__editorSource.indexOf('<div style="max-width:960px')
      // The fixture is checked in with CRLF line endings on Windows, so match
      // the closing element itself rather than requiring a literal LF suffix.
      const to = window.__editorSource.indexOf('</div>', from)
      return { from: view.state.doc.lineAt(from).number, to: view.state.doc.lineAt(to).number }
    })(),
  }))
  expect(baseline.inlineLine).toBe(true)
  expect(baseline.hiddenLines).toBeGreaterThan(0)
  expect(baseline.selectionLine).toBe(14)
  expect(baseline.scrollTop).toBeGreaterThan(150)
  expect(baseline.mappedFromLine).toBe(baseline.sourceRange.from)
  expect(baseline.mappedToLine).toBeLessThan(baseline.sourceRange.to)
  await expect.poll(async () => page.locator('.cm-draftly-html-preview img').first().evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true)
})

test('HTML block ranges track insertions and deletions before the block without moving selection', async ({ page }) => {
  await page.evaluate(() => {
    const view = window.__editorView
    const position = view.state.doc.toString().indexOf('<div style="max-width:960px')
    view.scrollDOM.scrollTop = view.lineBlockAt(position).top
    view.requestMeasure()
  })
  await expect.poll(() => page.evaluate(() => window.__htmlBlockRanges?.length ?? 0)).toBeGreaterThan(0)
  await page.evaluate(() => {
    window.__editorView.scrollDOM.scrollTop = 0
    window.__editorView.requestMeasure()
  })
  const baseline = await page.evaluate(() => {
    const view = window.__editorView
    const position = view.state.doc.line(14).from + 2
    view.dispatch({ selection: { anchor: position } })
    return { source: view.state.doc.toString(), blockFrom: window.__htmlBlockRanges[0]!.from, selection: position }
  })
  const inserted = 'Added before the HTML player.\n\n'
  await page.evaluate((text) => {
    const view = window.__editorView
    view.dispatch({ changes: { from: window.__htmlBlockRanges[0]!.from, insert: text } })
  }, inserted)
  const shifted = await page.evaluate(() => {
    const view = window.__editorView
    const block = window.__htmlBlockRanges[0]!
    const mapped = view.lineBlockAt(block.from)
    return {
      blockFrom: block.from,
      fromLine: view.state.doc.lineAt(mapped.from).number,
      toLine: view.state.doc.lineAt(mapped.to).number,
      selection: view.state.selection.main.head,
      selectionLine: view.state.doc.lineAt(view.state.selection.main.head).number,
    }
  })
  expect(shifted.blockFrom).toBe(baseline.blockFrom + inserted.length)
  expect(shifted.toLine - shifted.fromLine).toBeGreaterThan(10)
  expect(shifted.selection).toBe(baseline.selection)
  expect(shifted.selectionLine).toBe(14)

  await page.evaluate(({ from, text }) => {
    window.__editorView.dispatch({ changes: { from, to: from + text.length } })
  }, { from: baseline.blockFrom, text: inserted })
  expect(await page.evaluate(() => window.__editorView.state.doc.toString())).toBe(baseline.source)
  expect(await page.evaluate(() => window.__htmlBlockRanges[0]!.from)).toBe(baseline.blockFrom)
  expect(await page.evaluate(() => window.__editorView.state.selection.main.head)).toBe(baseline.selection)
})
