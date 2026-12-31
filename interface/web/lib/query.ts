// The reads of the interface: one cache for every screen. A screen names what
// it needs by a key and a read of interface/client; it gets the last answer at
// once, a fresh one when that is stale, and every other screen that shows the
// same key changes with it.
//
//   const flows = useQuery(['flows'], listFlows)
//   if (flows.data === undefined) return flows.problem ? <ErrorState .../> : <Skeleton />

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { type Problem, problemOf } from './errors.js'

export type Key = readonly (string | number | boolean | null | undefined)[]

interface Entry {
  data: unknown
  problem: Problem | undefined
  /** When the answer came, or 0. */
  at: number
  stale: boolean
  running: Promise<unknown> | undefined
  /** Counts the reads, so an answer that was overtaken changes nothing. */
  turn: number
  read: (() => Promise<unknown>) | undefined
  readonly listeners: Set<() => void>
  snapshot: Snapshot
}

interface Snapshot {
  readonly data: unknown
  readonly problem: Problem | undefined
  readonly fetching: boolean
  readonly at: number
}

const EMPTY: Snapshot = { data: undefined, problem: undefined, fetching: false, at: 0 }
const cache = new Map<string, Entry>()
/** Entries that nobody shows go when there are more than this many. */
const KEPT = 200

const nameOfKey = (key: Key): string => JSON.stringify(key)

function entryOf(name: string): Entry {
  let entry = cache.get(name)
  if (entry === undefined) {
    entry = {
      data: undefined,
      problem: undefined,
      at: 0,
      stale: true,
      running: undefined,
      turn: 0,
      read: undefined,
      listeners: new Set(),
      snapshot: EMPTY,
    }
    cache.set(name, entry)
    if (cache.size > KEPT) {
      for (const [other, held] of cache) {
        if (cache.size <= KEPT) break
        if (held.listeners.size === 0 && other !== name) cache.delete(other)
      }
    }
  }
  return entry
}

function publish(entry: Entry): void {
  entry.snapshot = {
    data: entry.data,
    problem: entry.problem,
    fetching: entry.running !== undefined,
    at: entry.at,
  }
  for (const listener of [...entry.listeners]) listener()
}

function run(entry: Entry): Promise<unknown> {
  if (entry.read === undefined) return Promise.resolve(entry.data)
  entry.turn += 1
  const turn = entry.turn
  entry.stale = false
  const running = entry.read().then(
    (data) => {
      if (turn !== entry.turn) return entry.running
      entry.data = data
      entry.problem = undefined
      entry.at = Date.now()
      entry.running = undefined
      publish(entry)
      return data
    },
    (error: unknown) => {
      if (turn !== entry.turn) return entry.running
      entry.problem = problemOf(error)
      entry.running = undefined
      // What the reader may no longer read does not stay on the screen (I8).
      if (entry.problem.kind === 'no-access' || entry.problem.kind === 'not-found') {
        entry.data = undefined
      }
      if (entry.problem.kind === 'signed-out') saySignedOut()
      publish(entry)
      return undefined
    }
  )
  entry.running = running
  publish(entry)
  return running
}

const signedOut = new Set<() => void>()
/** A read or a send found no session. */
export function saySignedOut(): void {
  for (const leave of signedOut) leave()
}
/** Hear that a read or a send found no session. */
export function onSignedOut(listener: () => void): () => void {
  signedOut.add(listener)
  return () => signedOut.delete(listener)
}

export interface Query<T> {
  /** The last answer; undefined until there is one. */
  readonly data: T | undefined
  /** Why the last read failed; `data` may still hold the answer before it. */
  readonly problem: Problem | undefined
  /** No answer yet and none failed: show the skeleton. */
  readonly loading: boolean
  /** A read is on its way, also behind an answer that shows. */
  readonly fetching: boolean
  /** The data is the answer to the key before this one (`keep`). */
  readonly previous: boolean
  readonly at: number
  readonly reload: () => Promise<unknown>
}

export interface QueryOptions {
  /** How long an answer counts as fresh, in milliseconds. */
  readonly staleMs?: number
  /** Read again after this long while the page is visible. */
  readonly pollMs?: number
  /** While a new key loads, keep the answer of the one before: for a table that pages. */
  readonly keep?: boolean
}

/** Read through the cache. A key of `null` reads nothing yet. */
export function useQuery<T>(
  key: Key | null,
  read: () => Promise<T>,
  options: QueryOptions = {}
): Query<T> {
  const { staleMs = 15_000, pollMs, keep = false } = options
  const name = key === null ? null : nameOfKey(key)
  const latest = useRef(read)
  latest.current = read

  const subscribe = useCallback(
    (listener: () => void) => {
      if (name === null) return () => undefined
      const entry = entryOf(name)
      entry.listeners.add(listener)
      return () => entry.listeners.delete(listener)
    },
    [name]
  )
  const snapshot = useSyncExternalStore(subscribe, () =>
    name === null ? EMPTY : (cache.get(name)?.snapshot ?? EMPTY)
  )

  useEffect(() => {
    if (name === null) return
    const entry = entryOf(name)
    const own = (): Promise<unknown> => latest.current()
    entry.read = own
    const fresh = !entry.stale && Date.now() - entry.at < staleMs && entry.problem === undefined
    if (entry.running === undefined && !fresh) void run(entry)
    const again = (): void => {
      if (document.visibilityState !== 'visible' || entry.running !== undefined) return
      entry.read = own
      if (Date.now() - entry.at >= staleMs) void run(entry)
    }
    window.addEventListener('focus', again)
    window.addEventListener('online', again)
    const timer =
      pollMs === undefined
        ? undefined
        : setInterval(() => {
            if (document.visibilityState === 'visible' && entry.running === undefined)
              void run(entry)
          }, pollMs)
    return () => {
      window.removeEventListener('focus', again)
      window.removeEventListener('online', again)
      if (timer !== undefined) clearInterval(timer)
    }
  }, [name, staleMs, pollMs])

  const before = useRef<unknown>(undefined)
  if (snapshot.data !== undefined) before.current = snapshot.data
  const previous = keep && snapshot.data === undefined && snapshot.problem === undefined
  const data = (previous ? before.current : snapshot.data) as T | undefined
  const reload = useCallback(() => {
    if (name === null) return Promise.resolve(undefined)
    const entry = entryOf(name)
    entry.read = () => latest.current()
    return run(entry)
  }, [name])
  return {
    data,
    problem: snapshot.problem,
    loading: data === undefined && snapshot.problem === undefined,
    fetching: snapshot.fetching,
    previous: previous && data !== undefined,
    at: snapshot.at,
    reload,
  }
}

/**
 * Something changed: every key that starts with these parts is stale. What
 * shows reads again at once, the rest when somebody opens it.
 */
export function invalidate(...prefix: Key): void {
  const start = nameOfKey(prefix).slice(0, -1)
  for (const [name, entry] of cache) {
    if (!(name === `${start}]` || name.startsWith(`${start},`) || prefix.length === 0)) continue
    entry.stale = true
    if (entry.listeners.size > 0) void run(entry)
  }
}

/** Change an answer in place, for an optimistic intent; the returned function takes it back. */
export function patch<T>(key: Key, change: (data: T) => T): () => void {
  const entry = cache.get(nameOfKey(key))
  if (entry === undefined || entry.data === undefined) return () => undefined
  const before = entry.data
  entry.data = change(before as T)
  publish(entry)
  return () => {
    entry.data = before
    publish(entry)
  }
}

/** Read once through the cache, outside a component: a search source, a prefetch. */
export async function readOnce<T>(key: Key, read: () => Promise<T>, staleMs = 60_000): Promise<T> {
  const entry = entryOf(nameOfKey(key))
  if (entry.data !== undefined && Date.now() - entry.at < staleMs) return entry.data as T
  entry.read ??= read
  await (entry.running ?? run(entry))
  if (entry.data === undefined) throw entry.problem ?? new Error('no answer')
  return entry.data as T
}

/** Forget every answer: another person signed in. */
export function forgetAll(): void {
  cache.clear()
}
