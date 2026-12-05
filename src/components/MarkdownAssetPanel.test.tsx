// @vitest-environment jsdom

import { act, createElement, createRef, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getJson } from '../lib/apiClient'
import type { DraftAsset, DraftAssetUploadResponse } from '../shared/assetTypes'
import { MarkdownAssetPanel, type MarkdownAssetPanelHandle } from './MarkdownAssetPanel'

vi.mock('../lib/apiClient', () => ({
  buildApiUrl: (path: string) => path,
  getJson: vi.fn(),
  sendJson: vi.fn(),
}))

vi.mock('../app/AdminBackgroundContext', () => ({
  useAdminBackground: () => ({ assetPublicUrlDebug: false }),
}))

vi.mock('../pages/pageStyles', () => ({
  usePageStyles: () => ({ card: 'card', row: 'row' }),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

describe('MarkdownAssetPanel document scope', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    vi.mocked(getJson).mockReset()
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.restoreAllMocks()
  })

  it('does not apply a completed upload to a different document session', async () => {
    const ref = createRef<MarkdownAssetPanelHandle>()
    const oldAssetsChange = vi.fn()
    const oldInsert = vi.fn()
    const oldBusyChange = vi.fn()
    const nextAssetsChange = vi.fn()
    const nextInsert = vi.fn()
    let resolveUpload!: (value: DraftAssetUploadResponse) => void
    const uploadResponse = new Promise<DraftAssetUploadResponse>((resolve) => { resolveUpload = resolve })
    vi.mocked(getJson).mockImplementation(async (path, init) => {
      if (path === '/assets' && init?.method === 'POST') return uploadResponse as never
      throw new Error(`Unexpected asset request: ${path}`)
    })

    const renderPanel = (documentKey: string, relativeId: string, onAssetsChange: (assets: DraftAsset[]) => void, onInsertMarkdown: (markdown: string) => string | undefined, onOperationBusyChange?: (busy: boolean) => void) =>
      createElement(MarkdownAssetPanel, {
        ref,
        documentKey,
        relativeId,
        draftId: `${documentKey}-id`,
        assets: [],
        onAssetsChange,
        onInsertMarkdown,
        onOperationBusyChange,
      })

    await act(async () => root.render(createElement(StrictMode, null, renderPanel('draft:one', 'first/post', oldAssetsChange, oldInsert, oldBusyChange))))

    let uploadOperation!: Promise<string[]>
    await act(async () => {
      uploadOperation = ref.current!.handleIncomingImageFiles([new File(['image'], 'cover.png', { type: 'image/png' })], 'paste')
    })
    await vi.waitFor(() => expect(getJson).toHaveBeenCalled(), { timeout: 1000 })
    expect(ref.current?.isOperationBusy()).toBe(true)
    expect(oldBusyChange).toHaveBeenLastCalledWith(true)
    expect(getJson).toHaveBeenCalledWith('/assets', expect.objectContaining({ method: 'POST' }))
    const requestBody = JSON.parse(String(vi.mocked(getJson).mock.calls[0]?.[1]?.body)) as { relativeId: string; draftId: string }
    expect(requestBody).toEqual(expect.objectContaining({ relativeId: 'first/post', draftId: 'draft:one-id' }))

    await act(async () => root.render(createElement(StrictMode, null, renderPanel('draft:two', 'second/post', nextAssetsChange, nextInsert))))

    const uploadedAsset = {
      draftId: 'draft:one-id',
      filename: 'cover.png',
      markdownPath: 'images/cover.png',
    } as DraftAsset
    await act(async () => {
      resolveUpload({ asset: uploadedAsset, manifest: { assets: [uploadedAsset] } } as DraftAssetUploadResponse)
      await uploadOperation
    })

    expect(oldAssetsChange).not.toHaveBeenCalled()
    expect(oldInsert).not.toHaveBeenCalled()
    expect(nextAssetsChange).not.toHaveBeenCalled()
    expect(nextInsert).not.toHaveBeenCalled()
    expect(getJson).toHaveBeenCalledTimes(1)
    expect(ref.current?.isOperationBusy()).toBe(false)
    expect(oldBusyChange).toHaveBeenLastCalledWith(false)
  })

  it('reports a recoverable insertion failure when an upload cannot create its edit request', async () => {
    const ref = createRef<MarkdownAssetPanelHandle>()
    const onAssetsChange = vi.fn()
    const onInsertMarkdown = vi.fn(() => undefined)
    const uploadedAsset = { draftId: 'draft-id', filename: 'cover.png', markdownPath: 'images/cover.png' } as DraftAsset
    vi.mocked(getJson).mockImplementation(async (path, init) => {
      if (path === '/assets' && init?.method === 'POST') return { asset: uploadedAsset, manifest: { assets: [uploadedAsset] } } as never
      if (String(path).startsWith('/assets?')) return { manifest: { assets: [uploadedAsset] } } as never
      throw new Error(`Unexpected asset request: ${String(path)}`)
    })

    await act(async () => root.render(createElement(MarkdownAssetPanel, {
      ref,
      documentKey: 'draft:one',
      relativeId: 'first/post',
      draftId: 'draft-id',
      assets: [],
      onAssetsChange,
      onInsertMarkdown,
    })))

    let requestIds!: string[]
    await act(async () => {
      requestIds = await ref.current!.handleIncomingImageFiles([new File(['image'], 'cover.png', { type: 'image/png' })], 'paste', undefined, 'paste-anchor')
    })

    expect(requestIds).toEqual([])
    expect(onInsertMarkdown).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('assets.uploadedButInsertNotQueued')
    expect(onAssetsChange).toHaveBeenCalledWith([uploadedAsset])
  })
})
