import { afterEach, describe, expect, it, vi } from 'vitest'
import { DraftSaveCoordinator } from './draftSaveCoordinator'

type Task = { sessionKey: string; localVersion: number; markdown: string }

afterEach(() => vi.useRealTimers())

describe('DraftSaveCoordinator', () => {
  it('debounces edits and saves the latest snapshot after the maximum wait', async () => {
    vi.useFakeTimers()
    const save = vi.fn(async (task: Task) => task.markdown)
    const coordinator = new DraftSaveCoordinator<Task, string>({
      save,
      onError: () => false,
      debounceMs: 2_000,
      maxWaitMs: 5_000,
    })
    coordinator.schedule({ sessionKey: 'doc', localVersion: 1, markdown: 'a' })
    await vi.advanceTimersByTimeAsync(1_500)
    coordinator.schedule({ sessionKey: 'doc', localVersion: 2, markdown: 'ab' })
    await vi.advanceTimersByTimeAsync(1_500)
    expect(save).not.toHaveBeenCalled()
    coordinator.schedule({ sessionKey: 'doc', localVersion: 3, markdown: 'abc' })
    await vi.advanceTimersByTimeAsync(1_999)
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save).toHaveBeenCalledWith({ sessionKey: 'doc', localVersion: 3, markdown: 'abc' })
  })

  it('keeps one request in flight and coalesces later edits', async () => {
    let release!: (result: string) => void
    const save = vi.fn((task: Task) => task.localVersion === 1
      ? new Promise<string>((resolve) => { release = resolve })
      : Promise.resolve(task.markdown))
    const coordinator = new DraftSaveCoordinator<Task, string>({ save, onError: () => false })
    const first = coordinator.flush({ sessionKey: 'doc', localVersion: 1, markdown: 'one' })
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    coordinator.schedule({ sessionKey: 'doc', localVersion: 2, markdown: 'two' })
    const latest = coordinator.flush({ sessionKey: 'doc', localVersion: 3, markdown: 'three' })
    expect(save).toHaveBeenCalledTimes(1)
    release('one')
    await expect(first).resolves.toBe('one')
    await expect(latest).resolves.toBe('three')
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith({ sessionKey: 'doc', localVersion: 3, markdown: 'three' })
  })

  it('retries transient errors with bounded backoff and stops permanent errors', async () => {
    vi.useFakeTimers()
    const save = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce('saved')
    const coordinator = new DraftSaveCoordinator<Task, string>({
      save,
      onError: () => true,
      retryDelay: () => 100,
    })
    const pending = coordinator.flush({ sessionKey: 'doc', localVersion: 1, markdown: 'local' })
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(100)
    await expect(pending).resolves.toBe('saved')
    expect(save).toHaveBeenCalledTimes(2)

    const rejected = new DraftSaveCoordinator<Task, string>({
      save: async () => { throw new Error('conflict') },
      onError: () => false,
    })
    await expect(rejected.flush({ sessionKey: 'doc', localVersion: 2, markdown: 'local' })).rejects.toThrow('conflict')
  })

  it('passes the error to the retry scheduler so Retry-After can be honored', async () => {
    vi.useFakeTimers()
    const rateLimit = new Error('rate limited')
    const save = vi.fn().mockRejectedValueOnce(rateLimit).mockResolvedValueOnce('saved')
    const retryDelay = vi.fn((_attempt: number, error: unknown) => error === rateLimit ? 2_500 : 100)
    const coordinator = new DraftSaveCoordinator<Task, string>({ save, onError: () => true, retryDelay })
    const pending = coordinator.flush({ sessionKey: 'doc', localVersion: 1, markdown: 'local' })
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(retryDelay).toHaveBeenCalledWith(1, rateLimit)
    await vi.advanceTimersByTimeAsync(2_499)
    expect(save).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(pending).resolves.toBe('saved')
  })

  it('does not let a canceled in-flight request settle or remove a replacement session entry', async () => {
    let releaseOld!: (result: string) => void
    const save = vi.fn((task: Task) => task.markdown === 'old'
      ? new Promise<string>((resolve) => { releaseOld = resolve })
      : Promise.resolve(task.markdown))
    const coordinator = new DraftSaveCoordinator<Task, string>({ save, onError: () => true })
    const oldWaiter = coordinator.flush({ sessionKey: 'doc', localVersion: 1, markdown: 'old' })
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))

    coordinator.cancelSession('doc')
    await expect(oldWaiter).rejects.toThrow('canceled')
    const newWaiter = coordinator.flush({ sessionKey: 'doc', localVersion: 1, markdown: 'new' })
    releaseOld('old result')

    await expect(newWaiter).resolves.toBe('new')
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('does not recreate retries for an in-flight request canceled with all pending tasks', async () => {
    let rejectOld!: (error: Error) => void
    const save = vi.fn(() => new Promise<string>((_resolve, reject) => { rejectOld = reject }))
    const onError = vi.fn(() => true)
    const coordinator = new DraftSaveCoordinator<Task, string>({ save, onError })
    const oldWaiter = coordinator.flush({ sessionKey: 'doc', localVersion: 1, markdown: 'old' })
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    coordinator.cancelPending()
    await expect(oldWaiter).rejects.toThrow('canceled')

    coordinator.schedule({ sessionKey: 'doc', localVersion: 2, markdown: 'new' })
    rejectOld(new Error('late failure'))
    await vi.waitFor(() => expect(onError).not.toHaveBeenCalled())
    expect(save).toHaveBeenCalledTimes(1)
  })
})
