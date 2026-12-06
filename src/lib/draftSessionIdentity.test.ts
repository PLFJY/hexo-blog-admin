// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTemporaryDraftSessionId, watchTemporaryDraftSession } from './draftSessionIdentity'

const channelInstances = new Set<TestBroadcastChannel>()

class TestBroadcastChannel {
  onmessage: ((event: MessageEvent) => void) | null = null
  readonly name: string

  constructor(name: string) {
    this.name = name
    channelInstances.add(this)
  }

  postMessage(data: unknown) {
    for (const channel of channelInstances) {
      if (channel !== this && channel.name === this.name) {
        queueMicrotask(() => channel.onmessage?.({ data } as MessageEvent))
      }
    }
  }

  close() {
    channelInstances.delete(this)
  }
}

describe('temporary draft session identity', () => {
  afterEach(() => {
    vi.useRealTimers()
    channelInstances.clear()
    window.sessionStorage.clear()
    window.localStorage.clear()
    vi.unstubAllGlobals()
  })

  it('reuses an existing identity for recovery, including after tab storage resets, and rotates explicit new drafts', () => {
    const first = createTemporaryDraftSessionId()
    expect(createTemporaryDraftSessionId()).toBe(first)

    const second = createTemporaryDraftSessionId(true)
    expect(second).not.toBe(first)
    expect(createTemporaryDraftSessionId()).toBe(second)

    window.sessionStorage.clear()
    expect(createTemporaryDraftSessionId()).toBe(second)
  })

  it('lets a copied tab detect the active owner and claim a new identity', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel)
    const settled = vi.fn()
    const closeOwner = watchTemporaryDraftSession('copied-id', vi.fn(), 120)
    const closeCopy = watchTemporaryDraftSession('copied-id', settled, 120)

    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(120)

    expect(settled).toHaveBeenCalledWith(true)
    closeCopy()
    closeOwner()
  })

  it('keeps one owner when copied tabs claim the same session without BroadcastChannel', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('BroadcastChannel', undefined)
    const firstSettled = vi.fn()
    const secondSettled = vi.fn()
    const closeFirst = watchTemporaryDraftSession('simultaneous-copy', firstSettled, 120)
    const closeSecond = watchTemporaryDraftSession('simultaneous-copy', secondSettled, 120)

    await vi.advanceTimersByTimeAsync(120)

    expect([firstSettled.mock.calls[0]?.[0], secondSettled.mock.calls[0]?.[0]].sort()).toEqual([false, true])
    closeFirst()
    closeSecond()
    expect(Object.keys(window.localStorage).filter((key) => key.startsWith('hexo-blog-admin:draft-session-owner:'))).toHaveLength(0)
  })

  it('detects a copied tab opened later without changing the existing owner', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('BroadcastChannel', undefined)
    const ownerSettled = vi.fn()
    const copySettled = vi.fn()
    const closeOwner = watchTemporaryDraftSession('later-copy', ownerSettled, 120)

    await vi.advanceTimersByTimeAsync(120)
    expect(ownerSettled).toHaveBeenCalledWith(false)

    const closeCopy = watchTemporaryDraftSession('later-copy', copySettled, 120)
    await vi.advanceTimersByTimeAsync(120)

    expect(copySettled).toHaveBeenCalledWith(true)
    expect(ownerSettled).toHaveBeenCalledTimes(1)
    closeCopy()
    closeOwner()
  })
})
