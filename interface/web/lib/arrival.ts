// What a new document does by itself and a move between two screens does not:
// it takes the focus from a control that is gone, and a screen reader says
// where the person is now (WCAG 2.4.3, 4.1.3).

import { useSyncExternalStore } from 'react'
import { onMove } from './router.js'

/** A move began, and no page has taken it up. */
let moving = false
let news = ''
const listeners = new Set<() => void>()
const say = (title: string): void => {
  if (title === news) return
  news = title
  for (const listener of [...listeners]) listener()
}

export function startMove(): void {
  moving = true
  say('')
}

if (typeof window !== 'undefined') {
  let path = window.location.pathname
  onMove(() => {
    // A filter or a tab in the query is the same page.
    const before = path
    path = window.location.pathname
    // The bare address only leads to the first page.
    if (path !== before && before !== '/') startMove()
  })
}

/**
 * The page with this title is there. The title takes the focus when nothing has
 * it, and is said when the focus is where the person left it.
 */
export function arrived(title: string, page: Document = document): void {
  if (!moving) return
  const lost = page.activeElement === null || page.activeElement === page.body
  const heading = page.querySelector<HTMLElement>('h1 [data-page-title]')
  if (lost && heading !== null) heading.focus({ preventScroll: true })
  else say(title)
  // A page that loads has no title to focus yet; it comes here again.
  moving = lost && heading === null
}

/** The title to say, for the one live region of the shell. */
export const newsOfPage = (): string => news
export const useNewsOfPage = (): string =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    newsOfPage,
    newsOfPage
  )
