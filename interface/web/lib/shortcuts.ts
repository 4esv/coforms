// Keyboard shortcuts. A screen names a key and what it does; the shell lists
// every shortcut that is live in the dialog of the account menu (`?`).

import { useEffect, useRef, useSyncExternalStore } from 'react'
import { readPref, usePref } from './prefs.js'

export interface Shortcut {
  /** `j`, `Enter`, `mod+k` (Cmd or Ctrl), or two keys in turn: `g i`. */
  readonly keys: string
  /** What it does, as a verb: "Open the request". */
  readonly label: string
  /** The part of the dialog that lists it. */
  readonly group?: string
}

/** Whether keys without Ctrl or Cmd do something (WCAG 2.1.4): a choice in Preferences. */
export const useLetters = () => usePref('letters', true)
const isLetter = (keys: string): boolean => /^\S( \S)?$/.test(keys)

/** Every live key with what it does; none for a key that an editor handles itself. */
const live = new Map<Shortcut, (() => void) | undefined>()
let listed: readonly Shortcut[] = []
const listeners = new Set<() => void>()
const relist = (): void => {
  listed = [...live.keys()]
  for (const listener of [...listeners]) listener()
}

/** Every shortcut that works on the page now. */
export function useShortcutList(): readonly Shortcut[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => listed
  )
}

/** Whether a menu can do what a shortcut does. */
export const canRun = (shortcut: Shortcut): boolean => live.get(shortcut) !== undefined

/** Do what a shortcut of the list does, from a menu that names it. */
export const runShortcut = (shortcut: Shortcut): void => live.get(shortcut)?.()

const typing = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches('input:not([type=checkbox]), textarea, select'))

/** A dialog, a menu or a sheet is open: its keys are its own. */
const covered = (): boolean =>
  document.querySelector(
    'dialog[open], [popover]:popover-open [role=menu], [popover]:popover-open [role=listbox]'
  ) !== null

let first: { readonly key: string; readonly at: number } | undefined
const SEQUENCE_MS = 900

/** The key ends a sequence that is live, such as `g r`, so it is not the key alone. */
const sequence = (event: KeyboardEvent): boolean =>
  first !== undefined &&
  performance.now() - first.at < SEQUENCE_MS &&
  listed.some((shortcut) => shortcut.keys === `${first?.key} ${event.key}`)

function pressed(keys: string, event: KeyboardEvent): boolean {
  if (keys.startsWith('mod+')) {
    return (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === keys.slice(4)
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return false
  // The space bar is a key too, not the gap between two of them.
  const parts = keys === ' ' ? [' '] : keys.split(' ')
  if (parts.length === 1) return event.key === keys && !sequence(event)
  return (
    first !== undefined &&
    first.key === parts[0] &&
    performance.now() - first.at < SEQUENCE_MS &&
    event.key === parts[1]
  )
}

if (typeof window !== 'undefined') {
  // After every other listener, so a sequence sees the key before this one. A
  // microtask would run between two listeners.
  window.addEventListener('keydown', (event) => {
    const key = typing(event.target) ? undefined : { key: event.key, at: performance.now() }
    setTimeout(() => {
      first = key
    })
  })
}

/** Run an action on a key while the component is on the page. */
export function useShortcut(
  shortcut: Shortcut,
  action: (event: KeyboardEvent) => void,
  options: { readonly when?: boolean; readonly inFields?: boolean } = {}
): void {
  const { when = true, inFields = shortcut.keys.startsWith('mod+') } = options
  const latest = useRef(action)
  latest.current = action
  const { keys, label, group } = shortcut
  useEffect(() => {
    if (!when) return
    const entry: Shortcut = group === undefined ? { keys, label } : { keys, label, group }
    live.set(entry, () => latest.current(new KeyboardEvent('keydown')))
    relist()
    const listen = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.repeat || !pressed(keys, event)) return
      if (!inFields && typing(event.target)) return
      if (isLetter(keys) && !readPref('letters', true)) return
      if (!keys.startsWith('mod+') && covered()) return
      event.preventDefault()
      latest.current(event)
    }
    window.addEventListener('keydown', listen)
    return () => {
      live.delete(entry)
      relist()
      window.removeEventListener('keydown', listen)
    }
  }, [keys, label, group, when, inFields])
}

/** List keys that a screen handles itself, as an editor does with its own focus. */
export function useListedShortcuts(shortcuts: readonly Shortcut[]): void {
  useEffect(() => {
    for (const entry of shortcuts) live.set(entry, undefined)
    relist()
    return () => {
      for (const entry of shortcuts) live.delete(entry)
      relist()
    }
  }, [shortcuts])
}
