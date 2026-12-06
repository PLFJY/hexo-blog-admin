export type DraftSaveTask = {
  sessionKey: string
  localVersion: number
}

type Waiter<Result> = {
  sessionKey: string
  localVersion: number
  entry: object
  resolve: (result: Result) => void
  reject: (error: unknown) => void
}

type SaveEntry<Task> = {
  task?: Task
  ready: boolean
  retryCount: number
  sequence: number
  debounceTimer?: ReturnType<typeof setTimeout>
  maxWaitTimer?: ReturnType<typeof setTimeout>
  retryTimer?: ReturnType<typeof setTimeout>
}

export class DraftSaveCoordinator<Task extends DraftSaveTask, Result> {
  private readonly saveTask: (task: Task) => Promise<Result>
  private readonly onError: (error: unknown, task: Task) => boolean
  private readonly debounceMs: number
  private readonly maxWaitMs: number
  private readonly retryDelay: (attempt: number, error: unknown) => number
  private readonly maxRetries: number
  private readonly entries = new Map<string, SaveEntry<Task>>()
  private readonly waiters: Array<Waiter<Result>> = []
  private sequence = 0
  private running = false
  private disposed = false

  constructor(options: {
    save: (task: Task) => Promise<Result>
    onError: (error: unknown, task: Task) => boolean
    debounceMs?: number
    maxWaitMs?: number
    maxRetries?: number
    retryDelay?: (attempt: number, error: unknown) => number
  }) {
    this.saveTask = options.save
    this.onError = options.onError
    this.debounceMs = options.debounceMs ?? 2_000
    this.maxWaitMs = options.maxWaitMs ?? 12_000
    this.maxRetries = options.maxRetries ?? 3
    this.retryDelay = options.retryDelay ?? ((attempt) => Math.min(1_000 * 2 ** (attempt - 1), 15_000))
  }

  schedule(task: Task) {
    if (this.disposed) return
    const entry = this.entryFor(task.sessionKey)
    entry.task = task
    entry.sequence = ++this.sequence
    entry.retryCount = 0
    if (entry.retryTimer) clearTimeout(entry.retryTimer)
    entry.retryTimer = undefined
    if (entry.debounceTimer) clearTimeout(entry.debounceTimer)
    entry.debounceTimer = setTimeout(() => this.makeReady(task.sessionKey), this.debounceMs)
    if (!entry.maxWaitTimer) entry.maxWaitTimer = setTimeout(() => this.makeReady(task.sessionKey), this.maxWaitMs)
  }

  flush(task: Task): Promise<Result> {
    if (this.disposed) return Promise.reject(new Error('Draft save coordinator is disposed'))
    const entry = this.entryFor(task.sessionKey)
    if (!entry.task || task.localVersion >= entry.task.localVersion) entry.task = task
    entry.sequence = ++this.sequence
    this.clearTimers(entry)
    entry.ready = true
    const result = new Promise<Result>((resolve, reject) => {
      this.waiters.push({ sessionKey: task.sessionKey, localVersion: task.localVersion, entry, resolve, reject })
    })
    void this.drain()
    return result
  }

  flushAll(): Promise<void> {
    const tasks: Task[] = []
    for (const entry of this.entries.values()) {
      if (!entry.task) continue
      tasks.push(entry.task)
      this.clearTimers(entry)
      entry.ready = true
    }
    const completions = tasks.map((task) => this.flush(task))
    return Promise.all(completions).then(() => undefined)
  }

  cancelSession(sessionKey: string, error = new Error('Draft save was canceled')) {
    const entry = this.entries.get(sessionKey)
    if (entry) {
      this.clearTimers(entry)
      this.entries.delete(sessionKey)
    }
    this.settleFailed(sessionKey, error)
  }

  cancelPending() {
    for (const entry of this.entries.values()) this.clearTimers(entry)
    this.entries.clear()
    const error = new Error('Draft save was canceled')
    for (const waiter of this.waiters.splice(0)) waiter.reject(error)
  }

  private entryFor(sessionKey: string) {
    let entry = this.entries.get(sessionKey)
    if (!entry) {
      entry = { ready: false, retryCount: 0, sequence: ++this.sequence }
      this.entries.set(sessionKey, entry)
    }
    return entry
  }

  private clearTimers(entry: SaveEntry<Task>) {
    if (entry.debounceTimer) clearTimeout(entry.debounceTimer)
    if (entry.maxWaitTimer) clearTimeout(entry.maxWaitTimer)
    if (entry.retryTimer) clearTimeout(entry.retryTimer)
    entry.debounceTimer = undefined
    entry.maxWaitTimer = undefined
    entry.retryTimer = undefined
  }

  private makeReady(sessionKey: string) {
    const entry = this.entries.get(sessionKey)
    if (!entry?.task) return
    this.clearTimers(entry)
    entry.ready = true
    void this.drain()
  }

  private settleSaved(task: Task, entry: SaveEntry<Task>, result: Result) {
    for (let index = this.waiters.length - 1; index >= 0; index -= 1) {
      const waiter = this.waiters[index]!
      if (waiter.sessionKey === task.sessionKey && waiter.entry === entry && waiter.localVersion <= task.localVersion) {
        this.waiters.splice(index, 1)
        waiter.resolve(result)
      }
    }
  }

  private settleFailed(sessionKey: string, error: unknown, throughVersion = Number.POSITIVE_INFINITY, entry?: SaveEntry<Task>) {
    for (let index = this.waiters.length - 1; index >= 0; index -= 1) {
      const waiter = this.waiters[index]!
      if (waiter.sessionKey === sessionKey && (!entry || waiter.entry === entry) && waiter.localVersion <= throughVersion) {
        this.waiters.splice(index, 1)
        waiter.reject(error)
      }
    }
  }

  private async drain() {
    if (this.running || this.disposed) return
    const candidate = Array.from(this.entries.entries())
      .filter(([, entry]) => entry.ready && entry.task)
      .sort((left, right) => left[1].sequence - right[1].sequence)[0]
    if (!candidate) return
    const [sessionKey, entry] = candidate
    const task = entry.task!
    entry.task = undefined
    entry.ready = false
    this.running = true
    try {
      const result = await this.saveTask(task)
      if (this.entries.get(sessionKey) !== entry) return
      entry.retryCount = 0
      this.settleSaved(task, entry, result)
      if (!entry.task && this.entries.get(sessionKey) === entry) this.entries.delete(sessionKey)
    } catch (error) {
      if (this.entries.get(sessionKey) !== entry) return
      const shouldRetry = (() => {
        try {
          return this.onError(error, task)
        } catch {
          return false
        }
      })()
      if (shouldRetry && entry.retryCount < this.maxRetries && !this.disposed) {
        entry.retryCount += 1
        const latestQueued = entry.task as Task | undefined
        if (!latestQueued || latestQueued.localVersion < task.localVersion) entry.task = task
        entry.retryTimer = setTimeout(() => {
          entry.retryTimer = undefined
          entry.ready = true
          void this.drain()
        }, Math.max(0, this.retryDelay(entry.retryCount, error)))
      } else {
        this.clearTimers(entry)
        if (this.entries.get(sessionKey) === entry) this.entries.delete(sessionKey)
        this.settleFailed(sessionKey, error, Number.POSITIVE_INFINITY, entry)
      }
    } finally {
      this.running = false
      void this.drain()
    }
  }
}
