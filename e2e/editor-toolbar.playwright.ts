import { expect, test } from '@playwright/test'

test('keeps formatting commands reachable when the editor toolbar gets narrow', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 })
  await page.goto('/e2e/fixtures/toolbar.html')

  const toolbar = page.getByRole('toolbar', { name: 'Markdown formatting toolbar' })
  await expect(toolbar).toBeVisible()
  await expect(toolbar).toHaveCSS('flex-wrap', 'nowrap')

  const moreButton = page.getByRole('button', { name: 'More formatting commands' })
  await expect(moreButton).toBeVisible()
  expect(await moreButton.evaluate((element) => element.getBoundingClientRect().right)).toBeLessThanOrEqual(320)
  await moreButton.click()
  await expect(page.getByRole('menuitem', { name: 'Quote' })).toBeVisible()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Highlight' })).toBeVisible()
  await page.keyboard.press('Escape')

  for (const width of [390, 430, 768, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(toolbar).toBeVisible()
    const layout = await toolbar.evaluate((element) => {
      const bounds = element.getBoundingClientRect()
      return {
        viewportWidth: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        toolbarRight: bounds.right,
        visibleButtons: [...element.querySelectorAll('button')]
          .filter((button) => getComputedStyle(button).visibility === 'visible' && button.getBoundingClientRect().width > 0)
          .map((button) => {
            const rect = button.getBoundingClientRect()
            return { label: button.getAttribute('aria-label'), left: rect.left, right: rect.right }
          }),
      }
    })
    expect(layout.documentWidth).toBeLessThanOrEqual(width)
    expect(layout.toolbarRight).toBeLessThanOrEqual(width + 1)
    expect(layout.visibleButtons.every((button) => button.right <= layout.toolbarRight + 1)).toBe(true)
    if (width <= 768) {
      await expect(moreButton).toBeVisible()
      expect(await moreButton.evaluate((element) => element.getBoundingClientRect().right)).toBeLessThanOrEqual(width)
    }
  }
  await expect(page.locator('button[aria-label="More formatting commands"]')).toHaveCSS('visibility', 'hidden')
  await expect(toolbar.getByRole('button', { name: 'Underline' })).toBeVisible()
})
