// One line that says what an act did. It is true for a moment only, so it goes
// after six seconds, when the page changes, and when its request moves on
// (useSubmitted). The library keeps it while the pointer or the focus is on it.

import {
  type ToastDismissFn,
  type ToastOptions,
  useToast as useLibraryToast,
} from '@astryxdesign/core/Toast'
import { useCallback } from 'react'
import { onMove } from './router.js'

const SHOWS_MS = 6_000
/** An act that says what it did, and then goes to a page or reads the request again, keeps its line. */
const SAME_ACT_MS = 600

interface Shown {
  readonly at: number
  readonly about: string | undefined
  readonly close: ToastDismissFn
}
const shown = new Set<Shown>()

function closeWhere(test: (one: Shown) => boolean): void {
  for (const one of [...shown].filter(test)) one.close()
}

/** The request moved on, so what was said about it is not true any more. */
export const closeToastsAbout = (request: string): void =>
  closeWhere((one) => one.about === request && performance.now() - one.at > SAME_ACT_MS)

let page = ''
/** The page that shows: its path, and the request that the inbox shows beside its list. */
const pageNow = (): string =>
  `${window.location.pathname} ${new URLSearchParams(window.location.search).get('request') ?? ''}`
onMove(() => {
  const next = pageNow()
  if (next === page) return
  page = next
  closeWhere((one) => performance.now() - one.at > SAME_ACT_MS)
})

export interface Line extends Omit<ToastOptions, 'isAutoHide' | 'autoHideDuration'> {
  /** The id of the request that it says something about, when that may change. */
  readonly about?: string
}

export function useToast(): (line: Line) => ToastDismissFn {
  const show = useLibraryToast()
  return useCallback(
    ({ about, onHide, ...line }: Line) => {
      page = pageNow()
      const one: Shown = {
        at: performance.now(),
        about,
        close: show({
          ...line,
          isAutoHide: true,
          autoHideDuration: SHOWS_MS,
          onHide: (reason) => {
            shown.delete(one)
            onHide?.(reason)
          },
        }),
      }
      shown.add(one)
      return one.close
    },
    [show]
  )
}
