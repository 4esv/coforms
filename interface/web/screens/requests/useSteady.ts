// A list that does not jump: while somebody reads it, new requests wait behind
// one line, "3 new requests", and a row that changed changes in its place.

import { useCallback, useRef, useState } from 'react'
import type { RequestRow } from '../../data/requests.js'

export interface Steady {
  readonly rows: readonly RequestRow[] | undefined
  /** How many requests came since the list was read. */
  readonly fresh: number
  /** Show them. */
  readonly accept: () => void
}

/** The rows that show, brought up to date by an answer, and how many of the answer wait. */
export function settle(
  shown: readonly RequestRow[],
  answer: readonly RequestRow[],
  grown: number
): { readonly rows: readonly RequestRow[]; readonly fresh: number } {
  const held = new Set(shown.map((row) => row.id))
  const next = new Map(answer.map((row) => [row.id, row]))
  const fresh = answer.filter((row) => !held.has(row.id)).length
  // Without a new request the answer is the list: a row that left it leaves.
  if (fresh === 0 || grown <= 0) return { rows: answer, fresh: 0 }
  return { rows: shown.map((row) => next.get(row.id) ?? row), fresh: Math.min(fresh, grown) }
}

/** Hold the rows of one question steady; another question, or `accept`, takes the answer as it is. */
export function useSteady(
  question: string,
  answer: { readonly items: readonly RequestRow[]; readonly total: number } | undefined,
  previous: boolean
): Steady {
  const held = useRef<
    { question: string; rows: readonly RequestRow[]; total: number; from: unknown } | undefined
  >(undefined)
  const [, again] = useState(0)
  const accept = useCallback(() => {
    held.current = undefined
    again((count) => count + 1)
  }, [])
  if (answer === undefined) return { rows: undefined, fresh: 0, accept }
  if (previous) return { rows: answer.items, fresh: 0, accept }
  const now = held.current
  if (now === undefined || now.question !== question) {
    held.current = { question, rows: answer.items, total: answer.total, from: answer }
    return { rows: answer.items, fresh: 0, accept }
  }
  const settled = settle(now.rows, answer.items, answer.total - now.total)
  if (now.from !== answer) {
    now.from = answer
    if (settled.fresh === 0) now.total = answer.total
    now.rows = settled.rows
  }
  return { rows: now.rows, fresh: settled.fresh, accept }
}
