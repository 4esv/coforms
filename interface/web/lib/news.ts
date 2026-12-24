// What an act on a request did, said on the page of that request: the line at the
// top, where the reader looks for whose turn it is. It covers nothing, and it is
// true until the request moves on or the reader goes to another page.

import { useSyncExternalStore } from 'react'
import { onMove } from './router.js'

export interface News {
  /** The id of the request. */
  readonly about: string
  /** The version of the request that the act left behind. */
  readonly version: number
  readonly title: string
  readonly detail: string | undefined
}

let now: News | undefined
let page = ''
const listeners = new Set<() => void>()
const set = (next: News | undefined): void => {
  now = next
  for (const listener of listeners) listener()
}

export function tellNews(news: News): void {
  page = window.location.pathname
  set(news)
}

onMove(() => {
  if (now !== undefined && window.location.pathname !== page) set(undefined)
})

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The news about a request, as long as it is true. */
export function useNews(about: string, version: number): News | undefined {
  const news = useSyncExternalStore(subscribe, () => now)
  return news?.about === about && version <= news.version ? news : undefined
}
