import { expect, test } from '@playwright/test'

test('code fence line numbers do not overlap in live preview or while editing', async ({ page }) => {
  await page.goto('/e2e/fixtures/html-layout.html')
  await page.waitForFunction(() => window.__editorView)

  for (const fence of ['```', '```js', '```js title="example" caption="Example"']) {
    const source = ['Before', fence, 'git fetch origin', 'git reset --hard origin/main', '```', 'After'].join('\n')
    await page.evaluate((doc) => {
      const view = window.__editorView
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc }, selection: { anchor: 0 } })
    }, source)

    for (const cursorLine of [1, 2, 3, 5]) {
      await page.evaluate((line) => {
        const view = window.__editorView
        view.dispatch({ selection: { anchor: view.state.doc.line(line).from } })
      }, cursorLine)
      await expect.poll(async () => page.evaluate(() => {
        const rows = [...window.__editorView.dom.querySelectorAll<HTMLElement>('.cm-lineNumbers .cm-gutterElement')]
          .filter((row) => /^[1-6]$/.test(row.textContent ?? ''))
          .map((row) => row.getBoundingClientRect())
        return rows.length === 6 && rows.every((row, index) => index === 0 || row.top >= rows[index - 1]!.bottom - 0.5)
      })).toBe(true)
    }
  }
})
