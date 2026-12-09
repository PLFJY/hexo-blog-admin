import { expect, test, type Page } from '@playwright/test'
import { installEditorApiMocks } from './helpers/editorApiMocks'

const initialMarkdown = '# Shared draft\n\nBase paragraph.\n'

test('separate browser sessions preserve stale local edits until a revision conflict is resolved', async ({ browser }) => {
  const contextA = await browser.newContext()
  const contextB = await browser.newContext()
  const pageA = await contextA.newPage()
  const pageB = await contextB.newPage()
  let cloudMarkdown = initialMarkdown
  let revision = 1
  const saveAttempts: Record<'a' | 'b', Array<{ expectedRevision?: number; markdown: string }>> = { a: [], b: [] }

  const installSession = async (page: Page, session: 'a' | 'b') => {
    await installEditorApiMocks(page, initialMarkdown)
    await page.route('**/api/drafts/fixture-draft', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'fixture-draft',
            relativeId: 'notes/mobile-editor',
            title: 'Shared draft',
            markdown: cloudMarkdown,
            updatedAt: '2026-01-01T00:00:00.000Z',
            revision,
          }),
        })
        return
      }
      if (route.request().method() === 'PUT') {
        const request = route.request().postDataJSON() as { expectedRevision?: number; markdown: string }
        saveAttempts[session].push(request)
        if (request.expectedRevision !== revision) {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({
              error: 'CONFLICT',
              code: 'REVISION_MISMATCH',
              latestDraft: {
                id: 'fixture-draft',
                relativeId: 'notes/mobile-editor',
                title: 'Shared draft',
                markdown: cloudMarkdown,
                updatedAt: '2026-01-01T00:00:01.000Z',
                revision,
              },
            }),
          })
          return
        }
        cloudMarkdown = request.markdown
        revision += 1
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'fixture-draft',
            relativeId: 'notes/mobile-editor',
            title: 'Shared draft',
            markdown: cloudMarkdown,
            updatedAt: '2026-01-01T00:00:02.000Z',
            revision,
          }),
        })
        return
      }
      await route.fallback()
    })
  }

  try {
    await Promise.all([installSession(pageA, 'a'), installSession(pageB, 'b')])
    await Promise.all([
      pageA.goto('/drafts/edit?draftId=fixture-draft'),
      pageB.goto('/drafts/edit?draftId=fixture-draft'),
    ])
    await Promise.all([
      expect(pageA.locator('.cm-content')).toBeVisible(),
      expect(pageB.locator('.cm-content')).toBeVisible(),
    ])

    await pageA.locator('.cm-content').click()
    await pageA.keyboard.press('ControlOrMeta+End')
    await pageA.keyboard.type('Device A edit')
    await pageA.keyboard.press('ControlOrMeta+s')
    await expect.poll(() => revision).toBe(2)
    expect(saveAttempts.a[0]?.expectedRevision).toBe(1)

    await pageB.locator('.cm-content').click()
    await pageB.keyboard.press('ControlOrMeta+End')
    await pageB.keyboard.type('Device B edit')
    await pageB.keyboard.press('ControlOrMeta+s')
    const conflict = pageB.getByRole('dialog')
    await expect(conflict).toBeVisible({ timeout: 8_000 })
    await expect(pageB.locator('.cm-content')).toContainText('Device B edit')
    await conflict.getByRole('button', { name: 'Open merge tool' }).click()
    await expect(conflict).toContainText('Device A edit')
    await expect(conflict).toContainText('Device B edit')
    expect(saveAttempts.b).toHaveLength(1)
    expect(saveAttempts.b[0]?.expectedRevision).toBe(1)

    await expect.poll(async () => pageB.evaluate(() => Object.entries(localStorage)
      .filter(([key]) => key.startsWith('editor-snapshot:'))
      .some(([, value]) => value.includes('Device B edit')))).toBe(true)
    await pageB.waitForTimeout(2_200)
    expect(saveAttempts.b).toHaveLength(1)

    await conflict.getByRole('button', { name: 'Keep both', exact: true }).click()
    await conflict.getByRole('button', { name: 'Apply merged result' }).click()
    await expect(pageB.locator('.cm-content')).toContainText('Device A edit')
    await pageB.getByRole('button', { name: 'Save to cloud drafts' }).click()
    await expect.poll(() => revision, { timeout: 8_000 }).toBe(3)
    expect(saveAttempts.b[1]?.expectedRevision).toBe(2)
    expect(cloudMarkdown).toContain('Device A edit')
    expect(cloudMarkdown).toContain('Device B edit')
  } finally {
    await Promise.all([contextA.close(), contextB.close()])
  }
})
