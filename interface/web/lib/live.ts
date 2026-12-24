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
export const setLiveMode = (next: Mode | 'none'): void => {
  if (mode === next) return
  mode = next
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

/** Follow a request or a form while the component shows; `present` is who else looks at it. */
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
    const opened = openRealtime({
      scope: JSON.parse(key) as Scope,
      seq: 0,
      onMode: setLiveMode,
      onChanged: (change) => latest.current(change),
      onPresence: setPresent,
      onReload: () => window.location.reload(),
    })
    channel.current = opened
    return () => {
      opened.close()
      channel.current = undefined
      setPresent([])
      setLiveMode('none')
    }
  }, [key])
  return { present, say: (where) => channel.current?.presence(where) }
}
