// The parts of a step that decide side by side (S20, WF-6, ADR 0037), in
// words. The engine says where each part stands and whom it waits for; this
// only names them. Pure.

import { groupOf } from '../../app/format.js'
import type { InstanceView, OwnPart, TrackerPart, TrackerStep } from '../../client/client.js'
import { list } from './conditions.js'
import { humanize } from './words.js'

/** A part as any read gives it: of a request, of a row or of a report. */
export interface PartLike {
  readonly key: string
  readonly label?: string | undefined
}
interface PartState extends PartLike {
  readonly state: string
}

/** What people call a part: the words of the form, else its key in words. */
export const partName = (part: PartLike): string => part.label ?? humanize(part.key)

/** "Legal", "Legal and Finance". */
export const partNames = (parts: readonly PartLike[]): string => list(parts.map(partName))

const inState = <P extends PartState>(parts: readonly P[] | undefined, state: string): P[] =>
  (parts ?? []).filter((part) => part.state === state)

/** The parts that nobody finished yet. */
export const waitingParts = <P extends PartState>(parts: readonly P[] | undefined): P[] =>
  inState(parts, 'waiting')

/** A part that waits for the reader, and for whom they decide there (AS-8). */
export type MyPart = TrackerPart & Pick<OwnPart, 'allowedOutcomes' | 'standsFor'>

/** The parts of the open step that the reader decides on, as the server says it (A9). */
export function partsOf(
  view: Pick<InstanceView, 'myParts' | 'status' | 'tracker'> | undefined
): readonly MyPart[] {
  const step = view?.tracker.find(({ key }) => key === view.status.currentStep)
  return (view?.myParts ?? []).flatMap((own) => {
    const part = step?.parts?.find(({ key }) => key === own.key)
    return part === undefined ? [] : [{ ...part, ...own }]
  })
}

/** "Waits for Registrar. Advisor and Finance approved." Empty for a step without parts. */
export function partsSentence(parts: readonly PartState[] | undefined): string {
  const waiting = waitingParts(parts)
  const approved = inState(parts, 'approved')
  return [
    ...(waiting.length === 0 ? [] : [`Waits for ${partNames(waiting)}.`]),
    ...(approved.length === 0 ? [] : [`${partNames(approved)} approved.`]),
  ].join(' ')
}

/**
 * Where an open request waits, with the parts it waits for: "Reviews: Legal and
 * Registrar". A part with too few people stands alone, because that one needs
 * somebody to act (I10).
 */
export function placeWords(
  step: string,
  parts: readonly (PartState & { readonly unroutable?: boolean | undefined })[] | undefined
): string {
  const waiting = waitingParts(parts)
  const short = waiting.filter((part) => part.unroutable === true)
  const named = short.length > 0 ? short : waiting
  return named.length === 0 ? step : `${step}: ${partNames(named)}`
}

/** "2 of 3 approved" for a group, "2 of 3 parts approved" for a step with parts. */
export function approvedWords(step: TrackerStep | undefined): string | undefined {
  const group = groupOf(step)
  if (group === undefined) return undefined
  if (step?.parts === undefined) return `${group.approvals} of ${group.required} approved`
  const approved = inState(step.parts, 'approved').length
  return `${approved} of ${group.required} parts approved`
}
