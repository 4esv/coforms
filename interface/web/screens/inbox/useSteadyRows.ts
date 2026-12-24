// A list that does not move under the reader. What arrives while they read is
// counted over the list and comes in when they ask for it; what is gone leaves.

import { useCallback, useMemo, useState } from 'react'

export interface SteadyRows<T> {
  readonly rows: readonly T[]
  /** How many arrived since the list showed. */
  readonly fresh: number
  readonly showAll: () => void
  /** Let one in at once: the reader brought it back. */
  readonly admit: (id: string) => void
}

/** The rows that the reader has seen, and how many came after them. An empty list has nothing to keep still. */
export function steadyRows<T extends { readonly id: string }>(
  rows: readonly T[],
  known: ReadonlySet<string>
): { readonly rows: readonly T[]; readonly fresh: number } {
  const seen = rows.filter((row) => known.has(row.id))
  return seen.length === 0 ? { rows, fresh: 0 } : { rows: seen, fresh: rows.length - seen.length }
}

export function useSteadyRows<T extends { readonly id: string }>(
  rows: readonly T[]
): SteadyRows<T> {
  const [known, setKnown] = useState<ReadonlySet<string>>(() => new Set(rows.map((row) => row.id)))
  const steady = useMemo(() => steadyRows(rows, known), [rows, known])
  // A list that filled from nothing shows everything, and holds still from then on.
  if (steady.fresh === 0 && rows.some((row) => !known.has(row.id))) {
    setKnown(new Set([...known, ...rows.map((row) => row.id)]))
  }
  const showAll = useCallback(
    () => setKnown((held) => new Set([...held, ...rows.map((row) => row.id)])),
    [rows]
  )
  const admit = useCallback((id: string) => setKnown((held) => new Set(held).add(id)), [])
  return { ...steady, showAll, admit }
}
