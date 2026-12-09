import { expect, test } from '@playwright/test'
import { installEditorApiMocks } from './helpers/editorApiMocks'
import { ensureFrontMatterDate } from '../src/shared/frontMatter'

test('editing stays local until the save shortcut writes the latest Markdown to cloud drafts', async ({ page }) => {
  const initialMarkdown = '# Auto-save\n\n'
  await installEditorApiMocks(page, initialMarkdown)
  let markdown = initialMarkdown
  let revision = 7
  const saves: Array<{ markdown: string; expectedRevision?: number }> = []
  await page.route('**/api/drafts/fixture-draft', async (route) => {
    const method = route.request().method()
    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'fixture-draft',
          relativeId: 'notes/mobile-editor',
          title: 'Auto-save',
          markdown,
          updatedAt: '2026-01-01T00:00:00.000Z',
          revision,
        }),
      })
      return
    }
    if (method === 'PUT') {
      const request = route.request().postDataJSON() as { markdown: string; expectedRevision?: number }
      saves.push(request)
      if (request.expectedRevision !== revision) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'CONFLICT', code: 'REVISION_MISMATCH' }),
        })
        return
      }
      markdown = request.markdown
      revision += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'fixture-draft',
          relativeId: 'notes/mobile-editor',
          title: 'Auto-save',
          markdown,
          updatedAt: '2026-01-01T00:00:01.000Z',
          revision,
        }),
      })
      return
    }
    await route.fallback()
  })

  await page.goto('/drafts/edit?draftId=fixture-draft')
  const editor = page.locator('.cm-content')
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('latest local text')

  await expect(page.getByText('Not written to cloud; auto-saved on this device')).toBeVisible()
  await expect.poll(() => page.evaluate(() => Object.entries(localStorage)
    .some(([key, value]) => key.startsWith('editor-snapshot:') && value.includes('latest local text')))).toBe(true)
  await page.waitForTimeout(2_500)
  expect(saves).toHaveLength(0)

  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => saves.length, { timeout: 8_000 }).toBe(1)
  expect(saves[0]?.expectedRevision).toBe(7)
  expect(saves[0]?.markdown).toContain('latest local text')
  expect(revision).toBe(8)
  await expect(page.getByText('Current content matches the cloud version')).toBeVisible()
})

test('a save shortcut while offline retries with the current revision after the connection returns', async ({ page }) => {
  const initialMarkdown = '# Offline recovery\n\n'
  await installEditorApiMocks(page, initialMarkdown)
  let markdown = initialMarkdown
  let revision = 2
  let offline = true
  const savedMarkdown: string[] = []
  let markFailed!: () => void
  const failedRequest = new Promise<void>((resolve) => { markFailed = resolve })
  page.on('requestfailed', (request) => {
    if (new URL(request.url()).pathname === '/api/drafts/fixture-draft') markFailed()
  })
  await page.route('**/api/drafts/fixture-draft', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'fixture-draft', relativeId: 'notes/mobile-editor', title: 'Offline recovery', markdown, updatedAt: '2026-01-01T00:00:00.000Z', revision }),
      })
      return
    }
    if (route.request().method() === 'PUT') {
      if (offline) {
        await route.abort('failed')
        return
      }
      const request = route.request().postDataJSON() as { markdown: string; expectedRevision: number }
      expect(request.expectedRevision).toBe(revision)
      savedMarkdown.push(request.markdown)
      markdown = request.markdown
      revision += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'fixture-draft', relativeId: 'notes/mobile-editor', title: 'Offline recovery', markdown, updatedAt: '2026-01-01T00:00:01.000Z', revision }),
      })
      return
    }
    await route.fallback()
  })

  await page.goto('/drafts/edit?draftId=fixture-draft')
  const editor = page.locator('.cm-content')
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.context().setOffline(true)
  await page.keyboard.type(' queued while offline')
  await page.keyboard.press('ControlOrMeta+s')
  await failedRequest
  await expect(editor).toContainText('queued while offline')

  offline = false
  await page.context().setOffline(false)
  await expect.poll(() => savedMarkdown.length, { timeout: 15_000 }).toBe(1)
  expect(savedMarkdown[0]).toContain('queued while offline')
  expect(revision).toBe(3)
})

test('a deleted cloud draft stays local until the user recovers it as a new draft', async ({ page }) => {
  const initialMarkdown = '# Draft removed in the cloud\n\n'
  await installEditorApiMocks(page, initialMarkdown)
  let saves = 0
  await page.route('**/api/drafts/fixture-draft', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'fixture-draft', relativeId: 'notes/mobile-editor', title: 'Removed draft', markdown: initialMarkdown, updatedAt: '2026-01-01T00:00:00.000Z', revision: 3 }),
      })
      return
    }
    if (route.request().method() === 'PUT') {
      saves += 1
      await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'NOT_FOUND' }) })
      return
    }
    await route.fallback()
  })

  await page.goto('/drafts/edit?draftId=fixture-draft')
  const editor = page.locator('.cm-content')
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('local content after cloud deletion')

  await expect(editor).toContainText('local content after cloud deletion')
  expect(saves).toBe(0)
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByRole('alert')).toContainText('The cloud draft was deleted')
  expect(saves).toBe(1)

  await page.getByRole('button', { name: 'Save as a new draft' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('button', { name: 'Properties', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Post ID' })).toHaveValue('notes/mobile-editor-recovered')
  await expect(editor).toContainText('local content after cloud deletion')
  await page.getByRole('button', { name: 'Close side panel' }).click()
  await expect(page.getByRole('button', { name: 'Save to cloud drafts' })).toBeEnabled()
})

test('a closed tab recovery snapshot is discoverable in a fresh tab', async ({ context, page }) => {
  const initialMarkdown = '# Recovery after restart\n\n'
  let markdown = initialMarkdown
  let revision = 4
  let saves = 0
  const installDraftRoutes = async (target: typeof page) => {
    await installEditorApiMocks(target, initialMarkdown)
    await target.route('**/api/drafts/fixture-draft', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'fixture-draft',
            relativeId: 'notes/mobile-editor',
            title: 'Recovery after restart',
            markdown,
            updatedAt: '2026-01-01T00:00:00.000Z',
            revision,
          }),
        })
        return
      }
      if (route.request().method() === 'PUT') {
        saves += 1
        const request = route.request().postDataJSON() as { markdown: string; expectedRevision: number }
        expect(request.expectedRevision).toBe(revision)
        markdown = request.markdown
        revision += 1
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'fixture-draft',
            relativeId: 'notes/mobile-editor',
            title: 'Recovery after restart',
            markdown,
            updatedAt: '2026-01-01T00:00:01.000Z',
            revision,
          }),
        })
        return
      }
      await route.fallback()
    })
  }

  await installDraftRoutes(page)
  await page.goto('/drafts/edit?draftId=fixture-draft')
  const editor = page.locator('.cm-content')
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('recovered after tab close')
  await expect(page.getByText('Not written to cloud; auto-saved on this device')).toBeVisible()
  expect(saves).toBe(0)
  await page.close()

  const reopened = await context.newPage()
  await installDraftRoutes(reopened)
  await reopened.goto('/drafts/edit?draftId=fixture-draft')
  await expect(reopened.locator('.cm-content')).toContainText('recovered after tab close')
  await expect(reopened.getByText('Not written to cloud; auto-saved on this device')).toBeVisible()
  expect(saves).toBe(0)
  await reopened.close()
})

test('a lost first-save response adopts the draft created by that request', async ({ page }) => {
  await installEditorApiMocks(page)
  await page.setViewportSize({ width: 390, height: 844 })
  let createdDraft: {
    id: string
    relativeId: string
    title: string
    markdown: string
    updatedAt: string
    revision: number
  } | undefined
  let createRequests = 0
  await page.route('**/api/drafts', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ drafts: createdDraft ? [createdDraft] : [] }) })
      return
    }
    if (route.request().method() === 'POST') {
      createRequests += 1
      const request = route.request().postDataJSON() as { relativeId: string; markdown: string; sourceRelativeId?: string }
      createdDraft = {
        id: request.relativeId,
        relativeId: request.relativeId,
        title: '',
        markdown: ensureFrontMatterDate(request.markdown, '2026-01-01T00:00:00.000Z'),
        updatedAt: '2026-01-01T00:00:00.000Z',
        revision: 1,
      }
      await route.abort('failed')
      return
    }
    await route.fallback()
  })

  await page.goto('/drafts/edit')
  await page.getByRole('button', { name: 'Properties', exact: true }).click()
  await page.getByRole('textbox', { name: 'Post ID' }).fill('notes/unknown-create')
  await page.getByRole('button', { name: 'Apply changes' }).click()
  await page.getByRole('button', { name: 'Close side panel' }).click()

  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('first save whose response is lost')
  await page.getByRole('button', { name: 'Save to cloud drafts' }).click()

  await expect.poll(() => page.url()).toContain('draftId=notes%2Funknown-create')
  await expect(editor).toContainText('first save whose response is lost')
  expect(createRequests).toBe(1)
  expect(createdDraft?.revision).toBe(1)
})

test('server normalization during a save preserves newer edits and pauses further saves for conflict review', async ({ page }) => {
  const initialMarkdown = '# Normalized draft\n\n'
  await installEditorApiMocks(page, initialMarkdown)
  let cloudMarkdown = initialMarkdown
  let revision = 5
  const saves: string[] = []
  let releaseResponse!: () => void
  let markRequestStarted!: () => void
  const responseGate = new Promise<void>((resolve) => { releaseResponse = resolve })
  const requestStarted = new Promise<void>((resolve) => { markRequestStarted = resolve })
  await page.route('**/api/drafts/fixture-draft', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'fixture-draft', relativeId: 'notes/mobile-editor', title: 'Normalized draft', markdown: cloudMarkdown, updatedAt: '2026-01-01T00:00:00.000Z', revision }),
      })
      return
    }
    if (route.request().method() === 'PUT') {
      const request = route.request().postDataJSON() as { markdown: string; expectedRevision: number }
      expect(request.expectedRevision).toBe(revision)
      saves.push(request.markdown)
      markRequestStarted()
      await responseGate
      cloudMarkdown = `${request.markdown}\nServer-normalized content.\n`
      revision += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'fixture-draft', relativeId: 'notes/mobile-editor', title: 'Normalized draft', markdown: cloudMarkdown, updatedAt: '2026-01-01T00:00:01.000Z', revision }),
      })
      return
    }
    await route.fallback()
  })

  await page.goto('/drafts/edit?draftId=fixture-draft')
  const editor = page.locator('.cm-content')
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('first edit')
  await page.keyboard.press('ControlOrMeta+s')
  await requestStarted
  await page.keyboard.type(' typed while saving')
  releaseResponse()

  const conflict = page.getByRole('dialog')
  await expect(conflict).toBeVisible()
  await expect(editor).toContainText('typed while saving')
  await conflict.getByRole('button', { name: 'Open merge tool' }).click()
  await expect(conflict).toContainText('Server-normalized content.')
  await page.waitForTimeout(2_200)
  expect(saves).toHaveLength(1)
  expect(cloudMarkdown).toContain('Server-normalized content.')
})

test('editing a formal article only creates a local recovery copy and never writes to GitHub', async ({ page }) => {
  await installEditorApiMocks(page)
  const writes: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/posts/') && request.method() !== 'GET') writes.push(`${request.method()} ${url.pathname}`)
  })

  await page.goto('/posts/edit?relativeId=notes/mobile-editor')
  const editor = page.locator('.cm-content')
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' formal article local edit')

  await expect(page.getByText('Not written to cloud; auto-saved on this device')).toBeVisible()
  await page.waitForTimeout(2_500)
  await expect(editor).toContainText('formal article local edit')
  expect(writes).toEqual([])
})

test('direct publishing a formal article binds the request to its loaded GitHub SHA', async ({ page }) => {
  await installEditorApiMocks(page, '# Formal article\n\n', { withAssets: true })
  let publishRequest: { expectedSha?: string; markdown?: string } | undefined
  await page.route('**/api/posts/publish', async (route) => {
    publishRequest = route.request().postDataJSON() as { expectedSha?: string; markdown?: string }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ commitSha: 'commit-formal-post', relativeId: 'notes/mobile-editor', markdown: publishRequest.markdown }),
    })
  })

  await page.goto('/posts/edit?relativeId=notes/mobile-editor')
  const editor = page.locator('.cm-content')
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' explicit publish edit')
  await page.getByRole('button', { name: 'Publish directly' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Confirm publish' }).click()

  await expect.poll(() => publishRequest?.expectedSha).toBe('mock-sha')
  expect(publishRequest?.markdown).toContain('explicit publish edit')
})
