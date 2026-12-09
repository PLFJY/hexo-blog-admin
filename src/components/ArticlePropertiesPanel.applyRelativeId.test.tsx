// @vitest-environment jsdom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ArticlePropertiesPanel } from './ArticlePropertiesPanel'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const markdown = (title: string) => `---\ntitle: ${title}\n---\nBody`

function Host({ settled = false }: { settled?: boolean }) {
  const [relativeId, setRelativeId] = useState('notes/original')
  return createElement(ArticlePropertiesPanel, {
    markdown: markdown(settled ? 'Renamed title' : 'Original'),
    relativeId,
    settledRequestId: settled ? 'apply-1' : undefined,
    onOpenYamlSource: () => {},
    onApply: () => {
      // DraftEditorPage applies the new ID immediately while the markdown edit
      // request reaches the editor asynchronously.
      setRelativeId('notes/renamed')
      return 'apply-1'
    },
  })
}

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })
})

afterEach(async () => { await act(async () => root.unmount()); container.remove() })

const inputs = () => container.querySelectorAll('input')
const idInput = () => inputs()[0] as HTMLInputElement
const titleInput = () => container.querySelector('textarea') as HTMLTextAreaElement
const applyButton = () => [...container.querySelectorAll('button')].find(button => button.textContent === 'editor.articleProperties.apply')!

async function setValue(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('applies a new article ID and title together without re-rendering forever', async () => {
  await act(async () => root.render(createElement(Host)))

  await setValue(idInput(), 'notes/renamed')
  await setValue(titleInput(), 'Renamed title')
  expect(applyButton().disabled).toBe(false)

  // React error #301 ("Too many re-renders") used to be thrown here because the
  // panel kept a stale ID baseline after the parent adopted the new ID.
  await act(async () => applyButton().click())

  expect(idInput().value).toBe('notes/renamed')
  expect(titleInput().value).toBe('Renamed title')
  expect(container.textContent).not.toContain('editor.articleProperties.conflict')

  // Once the asynchronous markdown transaction settles, the acknowledged
  // baseline catches up and Apply becomes idle again.
  await act(async () => root.render(createElement(Host, { settled: true })))
  expect(applyButton().disabled).toBe(true)
  expect(container.textContent).not.toContain('editor.articleProperties.pending')
  expect(container.textContent).not.toContain('editor.articleProperties.conflict')
})
