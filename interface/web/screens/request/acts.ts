// Who acted on each step last, and who can act on the open one. Pure.

import { groupOf } from '../../../app/format.js'
import type { InstanceView, TimelineEntry } from '../../../client/client.js'
import type { RequestRow } from '../../data/requests.js'
import { forWhom, isMine } from '../../lib/away.js'
import { count } from '../../lib/words.js'

const ENDS = new Set(['instance.submitted@1', 'step.completed@1', 'step.decided@1'])

/** The newest act that ended each step, without the ones that were undone or returned. */
export function actsOf(
  timeline: readonly TimelineEntry[] | undefined
): ReadonlyMap<string, TimelineEntry> {
  const acts = new Map<string, TimelineEntry>()
  for (const entry of timeline ?? []) {
    if (entry.step === undefined || entry.undone === true) continue
    if (ENDS.has(entry.type)) acts.set(entry.step, entry)
  }
  return acts
}

/** The ids of the people whose turn it is, and how many more there are. */
export function turnOf(
  view: InstanceView,
  row: RequestRow | undefined
): {
  readonly ids: readonly string[]
  readonly names: Readonly<Record<string, string>>
  readonly more: number
} {
  const step = view.tracker.find((entry) => entry.key === view.status.currentStep)
  const names = {
    ...view.names,
    ...Object.fromEntries((row?.assignees ?? []).map((one) => [one.id, one.displayName] as const)),
  }
  const { holder } = view.status
  if (holder !== undefined) return { ids: [holder], names, more: 0 }
  const group = groupOf(step)
  if (group !== undefined) return { ids: group.pending, names, more: 0 }
  const ids = (row?.assignees ?? []).map((one) => one.id)
  return { ids, names, more: Math.max(0, (row?.assigneeCount ?? ids.length) - ids.length) }
}

/** Whether it is the reader's turn: in their own place, or in that of a person who is away (AS-8). */
export const isTurnOf = (
  view: Pick<InstanceView, 'standsFor'>,
  ids: readonly string[],
  me: string
): boolean => ids.some((id) => isMine(view, id, me))

/** "you", "Ann Lee and you", "Ann Lee, Bo Marsh +2": the reader first, because that decides. */
export function turnWords(
  ids: readonly string[],
  me: string,
  nameOf: (id: string) => string,
  more = 0
): string {
  const names = [...(ids.includes(me) ? ['you'] : []), ...ids.filter((id) => id !== me).map(nameOf)]
  const others = names.length - 1 + more
  if (ids.includes(me) && others > 1) return `you and ${others} others`
  const rest = Math.max(0, names.length - 2) + more
  const shown = names.slice(0, 2)
  return rest > 0 ? `${shown.join(', ')} +${rest}` : shown.join(' and ')
}

/** "you for Ann Lee, or 1 other person": a turn that the reader has in the place of somebody who is away (AS-8). */
export const inPlaceWords = (person: string, others: number): string =>
  `you${forWhom(person)}${others === 0 ? '' : `, or ${count(others, 'other person', 'other people')}`}`
