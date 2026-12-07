// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { clearPageCache, readPageCache, reconcileData, writePageCache } from './pageCache'

afterEach(() => { sessionStorage.clear(); vi.useRealTimers() })

it('preserves unchanged objects across insertion and reordering by ID', () => {
  const first = { id: 'a', title: '中文标题', metadata: { published: true } }
  const second = { id: 'b', title: 'English' }
  const result = reconcileData([first, second], [{ ...second }, { id: 'c', title: 'New' }, { ...first, metadata: { published: true } }])
  expect(result[0]).toBe(second)
  expect(result[2]).toBe(first)
  expect(result[1].id).toBe('c')
})

it('accepts deletion and changed versions without mutating the cached baseline', () => {
  const previous = { sha: 'old', items: [{ id: 'a', value: 1 }, { id: 'b', value: 2 }] }
  const result = reconcileData(previous, { sha: 'new', items: [{ id: 'b', value: 3 }] })
  expect(result).toEqual({ sha: 'new', items: [{ id: 'b', value: 3 }] })
  expect(previous.items).toHaveLength(2)
  expect(previous.sha).toBe('old')
})

it('returns the same object when a response is unchanged', () => {
  const previous = { data: [{ id: 'a', title: 'Test' }] }
  expect(reconcileData(previous, structuredClone(previous))).toBe(previous)
})

it('expires snapshots and clears only page caches, preserving editor recovery', () => {
  vi.useFakeTimers()
  sessionStorage.setItem('editor-recovery', 'unsaved markdown')
  writePageCache('posts', { status: 'ready', posts: [] })
  expect(readPageCache('posts')).toEqual({ status: 'ready', posts: [] })
  vi.advanceTimersByTime(30 * 60 * 1000 + 1)
  expect(readPageCache('posts')).toBeUndefined()
  clearPageCache()
  expect(sessionStorage.getItem('hba-page-v1:posts')).toBeNull()
  expect(sessionStorage.getItem('editor-recovery')).toBe('unsaved markdown')
})
