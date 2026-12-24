// The changes that the server announces (RT-1): a screen follows one request or
// one form, and every read of it runs again when the server says it changed.
// The transport ladder is interface/app/realtime.ts; the shell shows its mode.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  type Changed,
  type Mode,
  openRealtime,
  type Present,
  type Realtime,
  type Scope,
} from '../../app/realtime.js'

let mode: Mode | 'none' = 'none'
const listeners = new Set<() => void>()
/** What each open channel says; the page shows the newest of them. */
const channels = new Map<symbol, Mode>()
export const setLiveMode = (channel: symbol, next: Mode | 'none'): void => {
  channels.delete(channel)
  if (next !== 'none') channels.set(channel, next)
  const now = [...channels.values()].at(-1) ?? 'none'
  if (mode === now) return
  mode = now
  for (const listener of [...listeners]) listener()
}

/** How changes reach the page: `none` when the screen follows nothing. */
export function useLiveMode(): Mode | 'none' {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => mode
  )
}

/** Whether the device has a connection. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    (listener) => {
      window.addEventListener('online', listener)
      window.addEventListener('offline', listener)
      return () => {
        window.removeEventListener('online', listener)
        window.removeEventListener('offline', listener)
      }
    },
    () => navigator.onLine !== false
  )
}

/**
 * Follow a request, a form or what concerns the reader (`{ person: 'me' }`)
 * while the component shows; `present` is who else looks at it.
 */
export function useLive(
  scope: Scope | undefined,
  changed: (change: Changed) => void
): { readonly present: readonly Present[]; readonly say: (where?: string) => void } {
  const [present, setPresent] = useState<readonly Present[]>([])
  const latest = useRef(changed)
  latest.current = changed
  const channel = useRef<Realtime | undefined>(undefined)
  const key = scope === undefined ? '' : JSON.stringify(scope)
  useEffect(() => {
    if (key === '') return
    const name = Symbol(key)
    const opened = openRealtime({
      scope: JSON.parse(key) as Scope,
      seq: 0,
      onMode: (next) => setLiveMode(name, next),
      onChanged: (change) => latest.current(change),
      onPresence: setPresent,
      onReload: () => window.location.reload(),
    })
    channel.current = opened
    return () => {
      opened.close()
      channel.current = undefined
      setPresent([])
      setLiveMode(name, 'none')
    }
  }, [key])
  return { present, say: (where) => channel.current?.presence(where) }
}
