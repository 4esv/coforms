// What happens to the open work of a person when they leave: what goes back to
// the others, and what then has nobody. Pure; the server does it (ID-5, A1).

import type { Submission } from '../../../client/client.js'

export interface Leaving {
  /** They took these, and others can take them. */
  readonly back: readonly Submission[]
  /** They are the only one who can act. */
  readonly alone: readonly Submission[]
  /** These wait for them and for others. */
  readonly shared: readonly Submission[]
}

export function leavingOf(person: string, rows: readonly Submission[]): Leaving {
  const others = (row: Submission): boolean =>
    row.assigneeCount > 1 || row.assignees.some((assignee) => assignee.id !== person)
  return {
    alone: rows.filter((row) => !others(row)),
    back: rows.filter((row) => others(row) && row.holder?.id === person),
    shared: rows.filter((row) => others(row) && row.holder?.id !== person),
  }
}

/** Requests in parts that one bulk action takes. */
export function parts<T>(rows: readonly T[], size = 100): readonly (readonly T[])[] {
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, index) =>
    rows.slice(index * size, (index + 1) * size)
  )
}
