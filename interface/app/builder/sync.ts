// Issue #294, DF-3, S03, A1, A4, I15, I16: the builder's copy of the shared
// draft. An edit is saved after a short pause through the draft write, which
// names the draft it is based on. What another person saved is merged in at
// once. A place both changed differently is held as a conflict: the server
// keeps their value, this copy shows mine, everything else goes on saving, and
// nobody waits. The state is always what the server confirmed, never a guess.

import { RequestRefused } from '../../client/client.js'
import {
  type Conflict,
  changedPlaces,
  type Definition,
  mergeThree,
  same,
  valueAt,
  withOrder,
  withValue,
} from './merge.js'

/** One read or write of the draft on the server. */
export type ServerDraft = {
  readonly version: number
  readonly draftHash?: string
  readonly definition: Definition
}

export type SaveState = 'saved' | 'saving' | 'offline' | 'conflict' | 'refused'

/** What the device keeps while an edit is not on the server yet (I15). */
export type Held = {
  readonly server: ServerDraft
  readonly view: Definition
  readonly conflicts: readonly Conflict[]
}

export type SyncDeps = {
  readonly read: () => Promise<ServerDraft>
  readonly write: (input: {
    readonly version: number
    readonly definition: Definition
    readonly baseHash?: string
  }) => Promise<ServerDraft>
  /** The state or the conflicts changed. */
  readonly onState: () => void
  /** Another person's change is in the view; the places name what changed. */
  readonly onRemote: (places: readonly string[]) => void
  readonly setTimer?: (callback: () => void, ms: number) => unknown
  readonly clearTimer?: (handle: unknown) => void
  readonly store?: {
    readonly load: () => Held | undefined
    readonly save: (held: Held | undefined) => void
  }
  readonly pauseMs?: number
}

export type Sync = {
  /** The draft as this person sees it, with their value at a place in conflict. */
  readonly view: () => Definition
  readonly server: () => ServerDraft
  readonly state: () => SaveState
  /** Why the server refused the last write; empty otherwise. */
  readonly reason: () => string
  readonly conflicts: () => readonly Conflict[]
  /** Whether an edit is not on the server yet. */
  readonly pending: () => boolean
  readonly edit: (next: Definition) => void
  readonly resolve: (path: string, choice: 'mine' | 'theirs') => void
  /** Save now, and wait for the answer. */
  readonly flush: () => Promise<void>
  /** Read what the server holds now and merge it in. */
  readonly refresh: () => Promise<void>
  readonly close: () => void
}

const RETRY_MS = 3000

export function createSync(initial: ServerDraft, deps: SyncDeps): Sync {
  const setTimer = deps.setTimer ?? ((callback, ms) => setTimeout(callback, ms))
  const clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as number))
  const pauseMs = deps.pauseMs ?? 600
  let server = initial
  let view = initial.definition
  let conflicts: readonly Conflict[] = []
  let timer: unknown
  let unreachable = false
  let refused: { readonly definition: Definition; readonly reason: string } | undefined
  // Reads and writes run one after the other, so an answer never applies to a
  // draft that another answer replaced.
  let queue: Promise<void> = Promise.resolve()
  let closed = false

  /** The view as the server may store it: their value at a place in conflict. */
  const sendable = (): Definition =>
    conflicts.reduce(
      (definition, conflict) =>
        conflict.order === true
          ? withOrder(definition, conflict.path, conflict.theirs as readonly string[])
          : withValue(definition, conflict.path, conflict.theirs, server.definition),
      view
    )
  const pending = (): boolean => !same(sendable(), server.definition)

  /** What the server holds at the place of a conflict now. */
  const theirsAt = (conflict: Conflict): unknown =>
    conflict.order === true
      ? keysAt(server.definition, conflict.path)
      : valueAt(server.definition, conflict.path)

  const settle = (): void => {
    conflicts = conflicts.filter((conflict) => {
      // Removing what holds the place settles it: the removal is an edit of its own.
      const holder = conflict.path.slice(0, conflict.path.lastIndexOf('/'))
      if (valueAt(view, holder) === undefined) return false
      const mine =
        conflict.order === true ? keysAt(view, conflict.path) : valueAt(view, conflict.path)
      return !same(mine, theirsAt(conflict))
    })
    deps.store?.save(pending() || conflicts.length > 0 ? { server, view, conflicts } : undefined)
    deps.onState()
  }

  /** Take what the server answered into the view; `from` is the draft the view was based on. */
  const rebase = (next: ServerDraft, from: Definition): void => {
    const merged = mergeThree(from, view, next.definition)
    const places = changedPlaces(from, next.definition)
    server = next
    view = merged.definition
    const fresh = merged.conflicts
    const replaced = (path: string): boolean =>
      fresh.some((conflict) => conflict.path === path || path.startsWith(`${conflict.path}/`))
    conflicts = [
      ...conflicts
        .filter((held) => !replaced(held.path))
        .map((held) => ({ ...held, theirs: theirsAt(held) })),
      ...fresh,
    ]
    settle()
    if (places.length > 0) deps.onRemote(places)
  }

  const read = async (): Promise<void> => {
    const from = server.definition
    const next = await deps.read()
    if (closed) return
    if (next.draftHash !== undefined && next.draftHash === server.draftHash) {
      server = { ...server, version: next.version }
      return
    }
    rebase(next, from)
  }

  const write = async (): Promise<void> => {
    if (timer !== undefined) clearTimer(timer)
    timer = undefined
    let last = ''
    for (let attempt = 0; attempt < 6 && pending(); attempt += 1) {
      const definition = sendable()
      if (refused !== undefined && same(refused.definition, definition)) return
      try {
        const answer = await deps.write({
          version: server.version,
          definition,
          ...(server.draftHash === undefined ? {} : { baseHash: server.draftHash }),
        })
        unreachable = false
        refused = undefined
        rebase(answer, definition)
      } catch (error: unknown) {
        if (error instanceof RequestRefused && error.status === 409) {
          // Someone saved first at the same place, or published: merge and try again.
          last = error.error
          await read()
          continue
        }
        if (error instanceof RequestRefused && error.status < 500) {
          refused = { definition, reason: error.error }
          deps.onState()
          return
        }
        throw error
      }
    }
    if (pending() && last !== '') {
      refused = { definition: sendable(), reason: last }
      deps.onState()
    }
  }

  /** Run one read or write after the others; a lost connection retries until it is back. */
  const run = (work: () => Promise<void>): Promise<void> => {
    queue = queue.then(async () => {
      if (closed) return
      try {
        await work()
        if (unreachable) {
          unreachable = false
          deps.onState()
        }
      } catch {
        unreachable = true
        if (closed) return
        schedule(RETRY_MS)
        deps.onState()
      }
    })
    return queue
  }
  const schedule = (ms: number): void => {
    if (closed) return
    if (timer !== undefined) clearTimer(timer)
    timer = setTimer(() => {
      timer = undefined
      // A write merges with what is there, so a read is needed only when nothing waits.
      void run(() => (pending() ? write() : read()))
    }, ms)
  }

  const held = deps.store?.load()
  if (held !== undefined) {
    // Edits this device kept from an earlier visit go in before anything else (I15).
    server = held.server
    view = held.view
    conflicts = held.conflicts
    rebase(initial, held.server.definition)
    if (pending()) schedule(pauseMs)
  }

  return {
    view: () => view,
    server: () => server,
    state: () => {
      if (unreachable) return 'offline'
      const waiting = pending()
      if (waiting && refused !== undefined && same(refused.definition, sendable())) return 'refused'
      if (waiting) return 'saving'
      return conflicts.length > 0 ? 'conflict' : 'saved'
    },
    reason: () => refused?.reason ?? '',
    conflicts: () => conflicts,
    pending,
    edit: (next) => {
      view = next
      settle()
      if (pending()) schedule(unreachable ? RETRY_MS : pauseMs)
    },
    resolve: (path, choice) => {
      const conflict = conflicts.find((entry) => entry.path === path)
      if (conflict === undefined) return
      conflicts = conflicts.filter((entry) => entry !== conflict)
      if (choice === 'theirs') {
        view =
          conflict.order === true
            ? withOrder(view, path, conflict.theirs as readonly string[])
            : withValue(view, path, conflict.theirs, server.definition)
      }
      settle()
      if (pending()) schedule(0)
    },
    flush: () => run(write),
    refresh: () => run(read),
    close: () => {
      if (timer !== undefined) clearTimer(timer)
      if (pending() && !unreachable) void run(write)
      queue = queue.then(() => {
        closed = true
      })
    },
  }
}

function keysAt(definition: Definition, path: string): unknown {
  const list = valueAt(definition, path)
  return Array.isArray(list) ? list.map((entry) => (entry as { key?: unknown }).key) : undefined
}
