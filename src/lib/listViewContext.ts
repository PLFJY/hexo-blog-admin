import { useLayoutEffect, useRef } from 'react'

type View = Record<string, string | string[]>
type Context<T> = { view: T; scrollTop: number }

// Presentation context only: selection and in-flight operations are never restored.
export function readListViewContext<T extends View>(key: string, defaults: T): Context<T> {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Context<T> | null
    const view = { ...defaults }
    for (const field of Object.keys(defaults) as Array<keyof T>) {
      const value = saved?.view?.[field]
      if (typeof defaults[field] === 'string' ? typeof value === 'string' : Array.isArray(value) && value.every((item) => typeof item === 'string')) {
        view[field] = value as T[keyof T]
      }
    }
    return { view, scrollTop: typeof saved?.scrollTop === 'number' && Number.isFinite(saved.scrollTop) ? Math.max(0, saved.scrollTop) : 0 }
  } catch {
    return { view: defaults, scrollTop: 0 }
  }
}

export function useListViewContext<T extends View>(key: string, view: T | null) {
  const restored = useRef(false)
  useLayoutEffect(() => {
    if (!view) return
    const main = document.querySelector('main')
    if (!main) return
    if (!restored.current) {
      main.scrollTop = readListViewContext(key, view).scrollTop
      restored.current = true
    }
    const save = () => {
      try { sessionStorage.setItem(key, JSON.stringify({ view, scrollTop: main.scrollTop })) } catch { /* List navigation also works without storage. */ }
    }
    save()
    main.addEventListener('scroll', save, { passive: true })
    return () => main.removeEventListener('scroll', save)
  }, [key, view])
}
