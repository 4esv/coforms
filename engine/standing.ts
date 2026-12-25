// Issue #318, S21, AS-8, AS-1, AS-7, AC-4, SE-2, I6, I8, I10, ADR 0038: who may
// act on one open task for a person who is away.
//
// A stand-in gets a task that waits for the person by name: they hold it, a
// target names them, or a group step waits for their decision. A task that a
// whole group or team may take has other people, so it stays with them. The
// right is read at each moment and stored nowhere (I6): the caller attaches it
// to the instance that it is about to judge, and it is gone with the period.
//
// A part of a step is a group round of its own (WF-6), so each rule here holds
// for each part: in one part a person counts once, and a stand-in who decides
// there already decides for themselves only.

import { type Absence, absenceOf } from './absence.js'
import { coversFlow } from './agents.js'
import { authorize, type Grant } from './authorize.js'
import type { FlowDefinition, FlowStep } from './definition.js'
import {
  applyingParts,
  currentRound,
  groupCompletionOf,
  isMet,
  openRound,
  type PartState,
  pendingOf,
  requiredOf,
  roundOfPart,
} from './group.js'
import type { Assignee, Instance } from './instance.js'
import type { ActorId, Event } from './operation.js'
import type { OutboxEntry } from './outbox.js'
import { partsIn, partsOf } from './parts.js'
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
  /** The part of the step that waits for the person (WF-6); absent on a step without parts. */
  readonly part?: string
  /** The outcomes that the person may choose on the step (AC-4). */
  readonly outcomes: readonly string[]
}

/** One part that a person may decide on now, and for whom (AS-8); no `standsFor` for themselves. */
export type PartSeat = { readonly part: string; readonly standsFor?: ActorId }

/** An instance with what a projection knows of its group step, where it holds no round. */
type Waiting = Instance & {
  readonly pending?: readonly ActorId[]
  readonly deciders?: readonly ActorId[]
  readonly decided?: readonly ActorId[]
  readonly openParts?: readonly PartState[]
}

/** The open task of a step, or of one part of it (WF-6). */
type OpenTask = {
  readonly part?: string
  /** Who it waits for by name. */
  readonly named: readonly ActorId[]
  /** Who takes part in its group round already. */
  readonly inRound: readonly ActorId[]
}

function openTasks(instance: Waiting): readonly OpenTask[] {
  const round = currentRound(instance)
  if (round !== undefined) {
    const taskOf = (own: typeof round): OpenTask => ({
      // A part that has approved waits for nobody.
      named: own === round || !isMet(own) ? pendingOf(own) : [],
      inRound: [...own.deciders, ...own.decisions.map((decision) => decision.actor)],
    })
    if (round.parts === undefined) return [taskOf(round)]
    return applyingParts(round).map((part) => ({ part, ...taskOf(roundOfPart(round, part)) }))
  }
  if (instance.openParts !== undefined) {
    return instance.openParts
      .filter(({ state }) => state === 'waiting')
      .map(({ key, pending, decided = [] }) => ({
        part: key,
        named: pending,
        inRound: [...pending, ...decided],
      }))
  }
  if (instance.pending !== undefined) {
    return [
      {
        named: instance.pending,
        inRound: [...(instance.deciders ?? instance.pending), ...(instance.decided ?? [])],
      },
    ]
  }
  if (instance.holder !== undefined) return [{ named: [instance.holder], inRound: [] }]
  return [{ named: namedMembers(instance.assignees, instance.currentStep), inRound: [] }]
}

/** Whether the open step waits for a person by name, so that a stand-in gets the task too (AS-8). */
export function waitsByName(instance: Instance, person: ActorId): boolean {
  return openTasks(instance).some(({ named }) => named.includes(person))
}

/**
 * Whether somebody could act on the open step in the place of a person at all:
 * not on a request of their own, and once in a group or in a part (AS-8, WF-6).
 */
export function mayStandIn(instance: Instance, standIn: ActorId, person: ActorId): boolean {
  return (
    standIn !== instance.starter &&
    openTasks(instance).some(
      ({ named, inRound }) => named.includes(person) && !inRound.includes(standIn)
    )
  )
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
 * of their own there. A part of a step is a round of its own. A draft has no task.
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
  const standing: Standing[] = []
  for (const { part, named, inRound } of openTasks(instance)) {
    for (const person of named) {
      for (const right of rights) {
        const { standIn } = right
        if (right.person !== person || !coversFlow(right, flow)) continue
        if (standIn === instance.starter || inRound.includes(standIn)) continue
        if (standing.some((one) => one.standIn === standIn && one.part === part)) continue
        const resource = `flow:${flow}/step:${step.key}`
        const outcomes = [...new Set([...(step.outcomes ?? []), 'send_back'])].filter((outcome) =>
          authorize(right.grants, `step.outcome:${outcome}`, resource)
        )
        standing.push({ standIn, person, ...(part === undefined ? {} : { part }), outcomes })
      }
    }
  }
  return standing.length === 0 ? instance : { ...instance, standing }
}

/** The right of an actor on the open task, when they stand in for somebody there. */
export function standingOf(instance: Instance, actor: ActorId): Standing | undefined {
  return standingsOf(instance, actor)[0]
}

/** The rights of an actor on the open task: one, or one for each part where they stand in (WF-6). */
export function standingsOf(instance: Instance, actor: ActorId): readonly Standing[] {
  return (instance.standing ?? []).filter((one) => one.standIn === actor)
}

/**
 * The person that an actor would act for on the open task now, or undefined when
 * it would be for themselves: they hold the task, or nobody does and it is
 * theirs to claim (AS-2). A person who may act alone needs nobody's place. On a
 * step with parts it is undefined too while a part waits for the actor: they
 * have both, and each decision names its part (WF-6).
 */
export function actsFor(instance: Instance, actor: ActorId): Standing | undefined {
  const parts = openTasks(instance).filter(({ part }) => part !== undefined)
  if (parts.length > 0) {
    return parts.some(({ named }) => named.includes(actor))
      ? undefined
      : standingOf(instance, actor)
  }
  const own =
    instance.holder === undefined
      ? instance.assignees.some(
          (assignee) => assignee.step === instance.currentStep && assignee.members.includes(actor)
        )
      : instance.holder === actor
  return own ? undefined : standingOf(instance, actor)
}

/** The parts that wait for a decision of the actor, their own or in the place of somebody (WF-6, AS-8). */
export function seatsWaiting(instance: Waiting, actor: ActorId): readonly PartSeat[] {
  const standings = standingsOf(instance, actor)
  return openTasks(instance).flatMap(({ part, named }) => {
    if (part === undefined) return []
    if (named.includes(actor)) return [{ part }]
    const standing = standings.find((one) => one.part === part)
    return standing === undefined ? [] : [{ part, standsFor: standing.person }]
  })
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

/**
 * The same for entries whose people the caller knows to be named: the ones a
 * reminder goes to. A stand-in who hears of the step for themselves gets no copy
 * for the same round, and on a step with parts one for the other parts (WF-6).
 */
export function copiedToStandIns(
  entries: readonly OutboxEntry[],
  named: (person: ActorId) => boolean,
  { away, flow, starter }: AwayOn
): readonly OutboxEntry[] {
  const about = (entry: OutboxEntry): readonly string[] => partsIn(entry.payload) ?? ['']
  const told = new Map<unknown, readonly string[]>()
  const tell = (person: unknown, parts: readonly string[]): void => {
    told.set(person, [...(told.get(person) ?? []), ...parts])
  }
  for (const entry of entries) tell(entry.payload.to, about(entry))
  return entries.flatMap((entry) => {
    const { to, rule } = entry.payload
    const absence = typeof to === 'string' && named(to) ? absenceOf(away, to, flow) : undefined
    if (absence === undefined || absence.standIn === starter) return [entry]
    const { standIn } = absence
    const both = { ...entry, payload: { ...entry.payload, standIn } }
    const parts = about(entry).filter((part) => told.get(standIn)?.includes(part) !== true)
    if (parts.length === 0) return [both]
    tell(standIn, parts)
    return [
      both,
      {
        ...entry,
        payload: {
          ...entry.payload,
          ...(entry.payload.parts === undefined ? {} : { parts }),
          to: standIn,
          standsFor: to,
          // The rule is a part of the key of a timed message, so each copy goes out once (I3).
          ...(rule === undefined ? {} : { rule: `${String(rule)}:${standIn}` }),
        },
      },
    ]
  })
}

/** One person who is away and whom a step waits for by name, with who stands in (AS-8). */
export type AwayOnStep = {
  readonly step: string
  /** The part that waits for them (WF-6). */
  readonly part?: string
  readonly person: ActorId
  readonly standIn: ActorId
  readonly until: number
  /** Whether the stand-in may act on the request. */
  readonly acts: boolean
}

/** The people of a step, or of each part of it, because each part is a round of its own (WF-6). */
function rounds(
  step: FlowStep,
  assignees: readonly Assignee[]
): readonly { readonly part?: string; readonly people: readonly Assignee[] }[] {
  const people = assignees.filter((entry) => entry.step === step.key)
  if (step.parts === undefined) return [{ people }]
  return partsOf(step).map(({ key }) => ({
    part: key,
    people: people.filter((entry) => entry.part === key),
  }))
}

/** Who a step waits for by name and is away, and whether their stand-in may act on the request (AS-8). */
export function awayOnStep(
  step: FlowStep,
  assignees: readonly Assignee[],
  { away, flow, starter }: AwayOn
): readonly AwayOnStep[] {
  const everyone = groupCompletionOf(step) !== undefined
  return rounds(step, assignees).flatMap(({ part, people }) => {
    const members = [...new Set(people.flatMap((entry) => entry.members))]
    const taken = new Set(everyone ? members : [])
    const named = everyone ? members : [...new Set(namedMembers(people, step.key))]
    return named.flatMap((person) => {
      const absence = absenceOf(away, person, flow)
      if (absence === undefined) return []
      const { standIn, until } = absence
      const acts = standIn !== starter && !taken.has(standIn)
      // A stand-in of two people in one group decides for one of them.
      if (everyone && acts) taken.add(standIn)
      const forPart = part === undefined ? {} : { part }
      return [{ step: step.key, ...forPart, person, standIn, until, acts }]
    })
  })
}

/**
 * The alert to the owner of a form when a step, or one part of it, waits for
 * people who are away and their stand-in may not act on this request (AS-8,
 * I10): they started it, or they have a decision of their own in the round.
 * Undefined while somebody can act. The task keeps its people, so it goes on
 * when one of them is back.
 */
export function stuckAlert(
  step: FlowStep,
  assignees: readonly Assignee[],
  owner: ActorId,
  on: AwayOn | undefined
): OutboxEntry | undefined {
  if (on === undefined || on.away.length === 0) return undefined
  const { away, flow } = on
  const whole = openRound(step, assignees, 0)
  const absences = awayOnStep(step, assignees, on)
  const stuck = rounds(step, assignees).flatMap(({ part, people }) => {
    const members = new Set(people.flatMap((entry) => entry.members))
    const present = [...members].filter((person) => absenceOf(away, person, flow) === undefined)
    const absent = absences.filter((one) => one.part === part)
    const able = present.length + absent.filter((one) => one.acts).length
    const round = whole === undefined || part === undefined ? whole : roundOfPart(whole, part)
    const needed = round === undefined ? 1 : requiredOf(round)
    return able >= needed ? [] : absent.filter((one) => !one.acts).slice(0, 1)
  })
  const [first] = stuck
  if (first === undefined) return undefined
  const alert = alertOwner(
    step.key,
    owner,
    stuck.flatMap(({ part }) => part ?? [])
  )
  const { person, standIn, until } = first
  return { ...alert, payload: { ...alert.payload, person, standIn, until } }
}
