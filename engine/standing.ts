// Issue #318, S21, AS-8, AS-1, AS-7, AC-4, SE-2, I6, I8, I10, ADR 0038: who may
// act on one open task for a person who is away.
//
// A stand-in gets a task that waits for the person by name: they hold it, a
// target names them, or a group step waits for their decision. A task that a
// whole group or team may take has other people, so it stays with them. The
// right is read at each moment and stored nowhere (I6): the caller attaches it
// to the instance that it is about to judge, and it is gone with the period.

import { type Absence, absenceOf } from './absence.js'
import { coversFlow } from './agents.js'
import { authorize, type Grant } from './authorize.js'
import type { FlowDefinition, FlowStep } from './definition.js'
import { currentRound, groupCompletionOf, openRound, pendingOf, requiredOf } from './group.js'
import type { Assignee, Instance } from './instance.js'
import type { ActorId, Event } from './operation.js'
import type { OutboxEntry } from './outbox.js'
import { isLiveTarget } from './resolve.js'
import { alertOwner } from './routing.js'

/** One person who stands in for another now, with what the other may do. */
export type StandInRight = {
  readonly standIn: ActorId
  readonly person: ActorId
  readonly flows: readonly string[]
  /** The grants that apply to the person who is away (AC-1). */
  readonly grants: readonly Grant[]
}

/** The right of one stand-in on the open task of one instance. */
export type Standing = {
  readonly standIn: ActorId
  readonly person: ActorId
  /** The outcomes that the person may choose on the step (AC-4). */
  readonly outcomes: readonly string[]
}

/** An instance with what a projection knows of its group step, where it holds no round. */
type Waiting = Instance & {
  readonly pending?: readonly ActorId[]
  readonly deciders?: readonly ActorId[]
  readonly decided?: readonly ActorId[]
}

/** Who the open step waits for by name, and who already takes part in its group round. */
function openTask(instance: Waiting): {
  readonly named: readonly ActorId[]
  readonly inRound: readonly ActorId[]
} {
  const round = currentRound(instance)
  if (round !== undefined) {
    return {
      named: pendingOf(round),
      inRound: [...round.deciders, ...round.decisions.map((decision) => decision.actor)],
    }
  }
  if (instance.pending !== undefined) {
    return {
      named: instance.pending,
      inRound: [...(instance.deciders ?? instance.pending), ...(instance.decided ?? [])],
    }
  }
  if (instance.holder !== undefined) return { named: [instance.holder], inRound: [] }
  return { named: namedMembers(instance.assignees, instance.currentStep), inRound: [] }
}

/** Whether the open step waits for a person by name, so that a stand-in gets the task too (AS-8). */
export function waitsByName(instance: Instance, person: ActorId): boolean {
  return openTask(instance).named.includes(person)
}

/** The people that the targets of a step name one by one: a user, a field, the starter, a manager (AS-1). */
function namedMembers(
  assignees: readonly Assignee[],
  step: string | undefined
): readonly ActorId[] {
  return assignees
    .filter((assignee) => assignee.step === step && !isLiveTarget(assignee.target))
    .flatMap((assignee) => assignee.members)
}

/**
 * The instance with the stand-ins of its open task (AS-8). Nobody stands in on
 * a request that they started, twice in one group round, or beside a decision
 * of their own there. A draft has no task.
 */
export function withStanding<T extends Instance>(
  instance: T,
  flow: string,
  definition: FlowDefinition,
  rights: readonly StandInRight[]
): T {
  const step = definition.steps.find((candidate) => candidate.key === instance.currentStep)
  if (
    rights.length === 0 ||
    step === undefined ||
    instance.submitted === false ||
    instance.done === true ||
    instance.withdrawal !== undefined
  ) {
    return instance
  }
  const { named, inRound } = openTask(instance)
  const standing: Standing[] = []
  for (const person of named) {
    for (const right of rights) {
      const { standIn } = right
      if (right.person !== person || !coversFlow(right, flow)) continue
      if (standIn === instance.starter || inRound.includes(standIn)) continue
      if (standing.some((one) => one.standIn === standIn)) continue
      const resource = `flow:${flow}/step:${step.key}`
      const outcomes = [...new Set([...(step.outcomes ?? []), 'send_back'])].filter((outcome) =>
        authorize(right.grants, `step.outcome:${outcome}`, resource)
      )
      standing.push({ standIn, person, outcomes })
    }
  }
  return standing.length === 0 ? instance : { ...instance, standing }
}

/** The right of an actor on the open task, when they stand in for somebody there. */
export function standingOf(instance: Instance, actor: ActorId): Standing | undefined {
  return instance.standing?.find((one) => one.standIn === actor)
}

/**
 * The person that an actor would act for on the open task now, or undefined when
 * it would be for themselves: they hold the task, or nobody does and it is
 * theirs to claim (AS-2). A person who may act alone needs nobody's place.
 */
export function actsFor(instance: Instance, actor: ActorId): Standing | undefined {
  const own =
    instance.holder === undefined
      ? instance.assignees.some(
          (assignee) => assignee.step === instance.currentStep && assignee.members.includes(actor)
        )
      : instance.holder === actor
  return own ? undefined : standingOf(instance, actor)
}

/** Whether an actor reads an instance because they decided on it for somebody (ADR 0021). */
export function hasStoodIn(instance: Instance, actor: ActorId): boolean {
  return instance.stoodIn?.some((one) => one.standIn === actor) === true
}

/** The instance with one more step that somebody decided for another person (I4). */
export function withStoodIn<T extends Instance>(
  instance: T,
  standIn: ActorId | undefined,
  step: string,
  standsFor: unknown
): T {
  if (standIn === undefined || typeof standsFor !== 'string') return instance
  return { ...instance, stoodIn: [...(instance.stoodIn ?? []), { standIn, step }] }
}

/** The person that the actor of an event stood in for (AS-8). */
export function standsForOf(event: Pick<Event, 'payload'>): ActorId | undefined {
  const { standsFor } = event.payload
  return typeof standsFor === 'string' ? standsFor : undefined
}

/** What the engine needs to tell the stand-ins of a task that it is theirs too (SE-2). */
export type AwayOn = {
  /** The absences that run now. */
  readonly away: readonly Absence[]
  readonly flow: string
  readonly starter?: ActorId
}

/**
 * The messages of one step with a copy for each stand-in (SE-2, AS-8). The
 * message to the person names the stand-in, and the copy names the person.
 * `everyone` is a group step, which waits for each of its people by name.
 */
export function withStandIns(
  entries: readonly OutboxEntry[],
  assignees: readonly Assignee[],
  everyone: boolean,
  on: AwayOn | undefined
): readonly OutboxEntry[] {
  if (on === undefined || on.away.length === 0) return entries
  const step = assignees[0]?.step
  const named = new Set(
    everyone ? assignees.flatMap(({ members }) => members) : namedMembers(assignees, step)
  )
  return copiedToStandIns(entries, (person) => named.has(person), on)
}

/** The same for entries whose people the caller knows to be named: the ones a reminder goes to. */
export function copiedToStandIns(
  entries: readonly OutboxEntry[],
  named: (person: ActorId) => boolean,
  { away, flow, starter }: AwayOn
): readonly OutboxEntry[] {
  const told = new Set(entries.map((entry) => entry.payload.to))
  return entries.flatMap((entry) => {
    const { to, rule } = entry.payload
    const absence = typeof to === 'string' && named(to) ? absenceOf(away, to, flow) : undefined
    if (absence === undefined || absence.standIn === starter) return [entry]
    const { standIn } = absence
    const both = { ...entry, payload: { ...entry.payload, standIn } }
    if (told.has(standIn)) return [both]
    told.add(standIn)
    return [
      both,
      {
        ...entry,
        payload: {
          ...entry.payload,
          to: standIn,
          standsFor: to,
          // The rule is a part of the key of a timed message, so each copy goes out once (I3).
          ...(rule === undefined ? {} : { rule: `${String(rule)}:${standIn}` }),
        },
      },
    ]
  })
}

/** Who a step waits for by name and is away, and whether their stand-in may act on the request (AS-8). */
export function awayOnStep(
  step: FlowStep,
  assignees: readonly Assignee[],
  { away, flow, starter }: AwayOn
): readonly {
  readonly step: string
  readonly person: ActorId
  readonly standIn: ActorId
  readonly until: number
  readonly acts: boolean
}[] {
  const people = assignees.filter((entry) => entry.step === step.key)
  const everyone = groupCompletionOf(step) !== undefined
  const members = [...new Set(people.flatMap((entry) => entry.members))]
  const taken = new Set(everyone ? members : [])
  return (everyone ? members : [...new Set(namedMembers(people, step.key))]).flatMap((person) => {
    const absence = absenceOf(away, person, flow)
    if (absence === undefined) return []
    const { standIn, until } = absence
    const acts = standIn !== starter && !taken.has(standIn)
    // A stand-in of two people in one group decides for one of them.
    if (everyone && acts) taken.add(standIn)
    return [{ step: step.key, person, standIn, until, acts }]
  })
}

/**
 * The alert to the owner of a form when a step waits for people who are away and
 * their stand-in may not act on this request (AS-8, I10): they started it, or
 * they have a decision of their own in the round. Undefined while somebody can
 * act. The task keeps its people, so it goes on when one of them is back.
 */
export function stuckAlert(
  step: FlowStep,
  assignees: readonly Assignee[],
  owner: ActorId,
  on: AwayOn | undefined
): OutboxEntry | undefined {
  if (on === undefined || on.away.length === 0) return undefined
  const { away, flow } = on
  const people = assignees.filter((entry) => entry.step === step.key)
  const present = new Set(
    people
      .flatMap((entry) => entry.members)
      .filter((person) => absenceOf(away, person, flow) === undefined)
  )
  const absent = awayOnStep(step, assignees, on)
  const stuck = absent.find((one) => !one.acts)
  const able = present.size + absent.filter((one) => one.acts).length
  const round = openRound(step, people, 0)
  const needed = round === undefined ? 1 : requiredOf(round)
  if (stuck === undefined || able >= needed) return undefined
  const alert = alertOwner(step.key, owner)
  return {
    ...alert,
    payload: { ...alert.payload, person: stuck.person, standIn: stuck.standIn, until: stuck.until },
  }
}
