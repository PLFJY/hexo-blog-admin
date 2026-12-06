import { expect, test } from '@playwright/test'
import { installEditorApiMocks } from './helpers/editorApiMocks'

const markdown = `---
title: A responsive article workspace
date: 2026-12-06 12:30:00 +08:00
updated: 2026-12-06 13:00:00 +08:00
tags:
  - mobile-writing
  - asset-safety
  - responsive-properties
categories:
  - product-notes
  - phase-six
published: true
---

# A responsive article workspace

Text for the full editor and preview.
`

const viewports = [
  { name: '320-phone', width: 320, height: 760 },
  { name: '390-phone', width: 390, height: 844 },
  { name: '430-phone', width: 430, height: 932 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'narrow-desktop', width: 1024, height: 768 },
  { name: 'desktop-wide', width: 1440, height: 900 },
  { name: 'inline-desktop', width: 1920, height: 960 },
]

test('Phase 6 article and draft workspaces render across themes, viewports, and drawer modes', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  await installEditorApiMocks(page, markdown, { withAssets: true })

  const workspaces = [
    { name: 'draft', url: '/drafts/edit?draftId=fixture-draft' },
    { name: 'article', url: '/posts/edit?relativeId=notes/mobile-editor' },
  ]

  for (const workspace of workspaces) {
    await page.emulateMedia({ colorScheme: 'light' })
    await page.goto(workspace.url)
    await expect(page.locator('.cm-editor')).toBeVisible()

    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme })
        await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme)
        await expect(page.getByRole('toolbar', { name: 'Markdown formatting toolbar' })).toBeVisible()
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
        const commandBar = page.getByTestId('document-command-bar')
        const commandBarGeometry = await commandBar.evaluate((element) => ({
          clientWidth: element.clientWidth,
          scrollWidth: element.scrollWidth,
        }))
        expect(commandBarGeometry.scrollWidth).toBeLessThanOrEqual(commandBarGeometry.clientWidth + 1)
        if (viewport.width <= 900) {
          await expect(commandBar.getByRole('button', { name: 'More actions' })).toBeVisible()
        } else {
          await expect(commandBar.getByRole('button', { name: 'More actions' })).toHaveCount(0)
        }
        await page.screenshot({
          path: testInfo.outputPath(`${workspace.name}-${viewport.name}-${theme}-workspace.png`),
          fullPage: false,
        })

        if (viewport.width !== 320 && viewport.width !== 1440 && viewport.width !== 1920) continue

        await page.getByRole('button', { name: 'Images', exact: true }).click()
        const assetsTab = page.getByRole('tab', { name: 'Images' })
        const propertiesTab = page.getByRole('tab', { name: 'Properties' })
        await expect(assetsTab).toBeVisible()
        await expect(propertiesTab).toBeVisible()

        if (viewport.width === 1920) {
          const drawer = page.getByTestId('article-inline-drawer')
          await expect(drawer).toBeVisible()
          await expect.poll(async () => {
            const rect = await drawer.boundingBox()
            return rect ? Math.abs(rect.x + rect.width - viewport.width) : Infinity
          }).toBeLessThanOrEqual(2)
        } else {
          await expect(page.getByTestId('article-inline-drawer')).toHaveCount(0)
        }

        await assetsTab.click()
        const assetPanel = page.getByTestId('markdown-asset-panel')
        await expect(assetPanel).toBeVisible()
        const assetGeometry = await assetPanel.evaluate((element) => ({
          clientWidth: element.clientWidth,
          scrollWidth: element.scrollWidth,
        }))
        expect(assetGeometry.scrollWidth).toBeLessThanOrEqual(assetGeometry.clientWidth + 1)
        await page.screenshot({
          path: testInfo.outputPath(`${workspace.name}-${viewport.name}-${theme}-assets.png`),
          fullPage: false,
        })

        await propertiesTab.click()
        await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('A responsive article workspace')
        const tagsInput = page.getByRole('combobox', { name: 'Tags' })
        await expect(tagsInput).toBeVisible()
        if (viewport.width === 320) {
          const tagRows = await tagsInput.evaluate((input) => {
            const control = input.closest('.fui-TagPickerControl')
            const group = control?.querySelector('.fui-TagPickerGroup')
            const tags = Array.from(group?.querySelectorAll('.fui-Tag') ?? []).map((tag) => {
              const rect = tag.getBoundingClientRect()
              return { top: rect.top, right: rect.right }
            })
            return { controlRight: control?.getBoundingClientRect().right ?? 0, tags }
          })
          expect(tagRows.tags.length).toBeGreaterThan(2)
          expect(new Set(tagRows.tags.map((tag) => tag.top)).size).toBeGreaterThan(1)
          expect(Math.max(...tagRows.tags.map((tag) => tag.right))).toBeLessThanOrEqual(tagRows.controlRight + 1)
        }
        await page.screenshot({
          path: testInfo.outputPath(`${workspace.name}-${viewport.name}-${theme}-properties.png`),
          fullPage: false,
        })

        if (workspace.name === 'draft' && viewport.width === 1920 && theme === 'dark') {
          const titleInput = page.getByRole('textbox', { name: 'Title' })
          await titleInput.fill('Edited from article properties')
          await expect(page.locator('.cm-content')).toContainText('title: A responsive article workspace')
          await page.getByRole('button', { name: 'Apply changes' }).click()
          await expect(page.locator('.cm-content')).toContainText('title: Edited from article properties')
        }

        await page.getByRole('button', { name: 'Close side panel' }).click()

        if (workspace.name === 'draft' && viewport.width === 320 && theme === 'light') {
          await page.getByRole('button', { name: 'More actions' }).click()
          await page.getByRole('menuitem', { name: 'Delete draft' }).click()
          const dialog = page.getByRole('dialog')
          await expect(dialog).toBeVisible()
          await page.waitForTimeout(350)
          await page.screenshot({ path: testInfo.outputPath('draft-320-phone-light-delete-dialog.png'), fullPage: false })
          await dialog.getByRole('button', { name: 'Cancel' }).click()
        }
      }
    }
  }
})
