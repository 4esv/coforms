// Issue #317, S20, WF-6, AS-7, I6: the seat that a person decides from.
//
// On a group step a person has one decision. On a step with parts they have one
// in each part that they belong to, so a decision names its part when the person
// belongs to more than one. The rules of a decision, a send back and a
// reassignment ask here, so they agree. Every function is pure (I6).
//
// Issue #318, AS-8: a person can also decide from the seat of somebody who is
// away. It is then the decision of that person, and each of the two takes part
// one time in a round, or in a part of it.

import {
  applyingParts,
  type GroupRound,
  hasDecided,
  isMet,
  roundOfPart,
  stoodInRound,
} from './group.js'
import type { ActorId } from './operation.js'
import type { Standing } from './standing.js'

/** The part that an action is about; no `part` on a step without parts. */
export type Seat = {
  readonly part?: string
  /** Whose seat it is, when the person stands in for somebody (AS-8). */
  readonly standsFor?: ActorId
}

/**
 * Why the person has no decision to make, in the words that follow "step <key>:":
 * the part does not exist or has no name in the request (`part`), nobody asks
 * the person (`person`), or the decision is made (`made`).
 */
export type NoSeat = { readonly refusal: string; readonly about: 'part' | 'person' | 'made' }

/**
 * The part that a person decides for now, or why they cannot decide (AS-7,
 * WF-6). `part` may stay out when the person belongs to one part only. It may
 * not when they belong to two, also when one of the two has its decision: a
 * request that is sent twice would otherwise decide for the other one.
 * `standings` are the seats of people who are away that the person may use now.
 */
export function seatOf(
  round: GroupRound,
  person: ActorId,
  part?: string,
  standings: readonly Standing[] = []
): Seat | NoSeat {
  const tookPart = (own: GroupRound): boolean =>
    hasDecided(own, person) || stoodInRound(own, person)
  if (round.parts === undefined) {
    if (part !== undefined) return none('part', `the step has no parts, so it has no part ${part}`)
    if (tookPart(round)) return none('made', decided(person))
    if (round.deciders.includes(person)) return {}
    const [standing] = standings
    return standing === undefined
      ? none('person', `${person} is not an assignee`)
      : { standsFor: standing.person }
  }
  const mine = applyingParts(round).filter((key) => {
    const own = roundOfPart(round, key)
    return (
      own.deciders.includes(person) ||
      tookPart(own) ||
      standings.some((standing) => standing.part === key)
    )
  })
  if (part !== undefined) {
    const unknown = unknownPart(round, part)
    if (unknown !== undefined) return none('part', unknown)
    if (!mine.includes(part))
      return none('person', `${person} is not an assignee of the part ${part}`)
  } else if (mine.length > 1) {
    return none('part', `${person} decides for ${mine.join(' and ')}; name the part`)
  }
  const key = part ?? mine[0]
  if (key === undefined) return none('person', `${person} is not an assignee`)
  const own = roundOfPart(round, key)
  if (tookPart(own)) return none('made', `${decided(person)} (part ${key})`)
  if (isMet(own)) return none('made', `the part ${key} has approved, so it needs no more decisions`)
  if (own.deciders.includes(person)) return { part: key }
  const standing = standings.find((one) => one.part === key)
  return standing === undefined
    ? none('person', `${person} is not an assignee of the part ${key}`)
    : { part: key, standsFor: standing.person }
}

/** The outcomes that a person may choose from a seat; undefined for their own, where their grants say it (AC-4). */
export function outcomesOf(
  seat: Seat,
  standings: readonly Standing[]
): readonly string[] | undefined {
  if (seat.standsFor === undefined) return undefined
  return standings.find((one) => one.person === seat.standsFor && one.part === seat.part)?.outcomes
}

/** Why a part cannot be acted on: the step has no such part, or it does not apply (WF-6). */
export function unknownPart(round: GroupRound, part: string): string | undefined {
  const found = round.parts?.find((one) => one.key === part)
  if (found === undefined) {
    const known = (round.parts ?? []).map(({ key }) => key)
    return known.length === 0
      ? `the step has no parts, so it has no part ${part}`
      : `the step has no part ${part}; it has ${known.join(', ')}`
  }
  return found.condition === undefined
    ? undefined
    : `the part ${part} does not apply to this request`
}

const none = (about: NoSeat['about'], refusal: string): NoSeat => ({ refusal, about })

function decided(person: ActorId): string {
  return `${person} has already decided; undo that decision to change it`
}
