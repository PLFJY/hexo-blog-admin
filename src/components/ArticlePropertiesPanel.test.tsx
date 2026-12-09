// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ArticlePropertiesPanel } from './ArticlePropertiesPanel'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

let root: Root
let container: HTMLDivElement
const onApply = vi.fn<Parameters<typeof ArticlePropertiesPanel>[0]['onApply']>(() => 'apply-1')
const markdown = (title: string) => `---\n# retained comment\ntitle: ${title}\ncustom: { nested: true }\n---\nBody`

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  onApply.mockClear()
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })
})

afterEach(async () => { await act(async () => root.unmount()); container.remove() })

async function render(title: string, settledRequestId?: string) {
  await act(async () => root.render(createElement(ArticlePropertiesPanel, {
    markdown: markdown(title), relativeId: 'notes/test', onOpenYamlSource: () => {}, onApply, settledRequestId,
  })))
}

function titleInput() { return container.querySelector('textarea') as HTMLTextAreaElement }
function applyButton() { return [...container.querySelectorAll('button')].find(button => button.textContent === 'editor.articleProperties.apply')! }

async function editTitle(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(titleInput(), value)
    titleInput().dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('acknowledges Apply before clearing its transaction and follows Undo without a false conflict', async () => {
  await render('Original')
  await editTitle('Applied')
  await act(async () => applyButton().click())
  expect(onApply).toHaveBeenCalledOnce()
  await render('Applied', 'apply-1')
  expect(applyButton().disabled).toBe(true)
  expect(container.textContent).not.toContain('editor.articleProperties.pending')
  expect(container.textContent).not.toContain('editor.articleProperties.conflict')
  await render('Original', 'apply-1')
  expect(titleInput().value).toBe('Original')
  expect(applyButton().disabled).toBe(true)
})

it('keeps newer form edits when an earlier Apply settles', async () => {
  await render('Original')
  await editTitle('Applied')
  await act(async () => applyButton().click())
  await editTitle('Newer unfinished title')
  await render('Applied', 'apply-1')
  expect(titleInput().value).toBe('Newer unfinished title')
  expect(applyButton().disabled).toBe(false)
  expect(container.textContent).not.toContain('editor.articleProperties.conflict')
  await act(async () => applyButton().click())
  expect(onApply.mock.calls.at(-1)?.[0]).toEqual([{ key: 'title', value: 'Newer unfinished title', expectedValue: 'Applied' }])
})

it('keeps a rejected form editable and reports a real concurrent field change', async () => {
  await render('Original')
  await editTitle('Local')
  await act(async () => applyButton().click())
  await render('Cloud', 'apply-1')
  expect(titleInput().value).toBe('Local')
  expect(applyButton().disabled).toBe(true)
  expect(container.textContent).toContain('editor.articleProperties.conflict')
})
