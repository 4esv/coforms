// Issue #294, DF-3, A1: undo and redo of one's own edits. An entry holds the
// draft before and after one edit. Undoing merges the reverse of that edit
// into the draft as it is now, so what other people did since stays, and the
// result is saved like any other edit. Pure apart from its two stacks (I6).

import { type Definition, mergeThree, same } from './merge.js'

type Entry = { readonly before: Definition; after: Definition; readonly place: string; at: number }

/** What an undo or a redo gives: the new draft, and the places another person changed since. */
export type Step = { readonly definition: Definition; readonly kept: readonly string[] }

export type History = {
  /** Record one edit; edits of one place in quick succession are one entry. */
  readonly record: (before: Definition, after: Definition, place: string, at: number) => void
  readonly undo: (current: Definition) => Step | undefined
  readonly redo: (current: Definition) => Step | undefined
  readonly canUndo: () => boolean
  readonly canRedo: () => boolean
}

/** Typing in one place counts as one edit while the pauses are shorter than this. */
const TYPING_MS = 1200
const LIMIT = 100

export function createHistory(): History {
  const done: Entry[] = []
  const undone: Entry[] = []
  const step = (
    from: Entry[],
    to: Entry[],
    current: Definition,
    pick: (entry: Entry) => readonly [Definition, Definition]
  ): Step | undefined => {
    for (;;) {
      const entry = from.pop()
      if (entry === undefined) return undefined
      to.push(entry)
      const [base, target] = pick(entry)
      const merged = mergeThree(base, current, target)
      const kept = merged.conflicts.map((conflict) => conflict.path)
      // An entry that others have overwritten changes nothing: say so.
      if (same(merged.definition, current) && kept.length === 0) continue
      return { definition: merged.definition, kept }
    }
  }
  return {
    record: (before, after, place, at) => {
      if (same(before, after)) return
      undone.length = 0
      const last = done.at(-1)
      if (last !== undefined && last.place === place && at - last.at < TYPING_MS) {
        // Another person's change may lie between two keystrokes; it stays out of the entry.
        if (same(last.after, before)) {
          last.after = after
          last.at = at
          return
        }
      }
      done.push({ before, after, place, at })
      if (done.length > LIMIT) done.shift()
    },
    undo: (current) => step(done, undone, current, (entry) => [entry.after, entry.before]),
    redo: (current) => step(undone, done, current, (entry) => [entry.before, entry.after]),
    canUndo: () => done.length > 0,
    canRedo: () => undone.length > 0,
  }
}
