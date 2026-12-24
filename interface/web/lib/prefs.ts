// What a person chose for this device: the theme, the columns of a table, the
// collapsed navigation. Nothing of a request is kept here (I11).

import { useCallback, useSyncExternalStore } from 'react'

const listeners = new Set<() => void>()
const held = new Map<string, unknown>()

// Another tab of this device changed a choice, so this one follows.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', ({ key }) => {
    if (key !== null && !key.startsWith('coforms.pref.')) return
    if (key === null) held.clear()
    else held.delete(key.slice('coforms.pref.'.length))
    for (const listener of [...listeners]) listener()
  })
}

function read<T>(name: string, fallback: T): T {
  if (held.has(name)) return held.get(name) as T
  let value: unknown = fallback
  try {
    const text = localStorage.getItem(`coforms.pref.${name}`)
    if (text !== null) value = JSON.parse(text)
  } catch {
    // A browser that keeps nothing uses the default.
  }
  held.set(name, value)
  return value as T
}

/** A choice as it stands now, outside a component. */
export const readPref = read

/** Hear every change of a choice. */
export function onPref(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** One choice, with its default, shared by every component that names it. */
export function usePref<T>(name: string, fallback: T): readonly [T, (next: T) => void] {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => read(name, fallback)
  )
  const set = useCallback(
    (next: T) => {
      held.set(name, next)
      try {
        localStorage.setItem(`coforms.pref.${name}`, JSON.stringify(next))
      } catch {
        // The choice holds until the page closes.
      }
      for (const listener of [...listeners]) listener()
    },
    [name]
  )
  return [value, set]
}
