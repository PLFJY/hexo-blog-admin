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
})
