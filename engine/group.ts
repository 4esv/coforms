// Issue #293, S17, AS-7, ADR 0017, I5, I6, I10, I13: the round of a group
// step, where several people each record one decision.
//
// A step with `completion` "all" or a count opens a round when the instance
// enters it: the people its targets resolved to are the deciders, and the set
// does not follow the group afterwards. This module holds the round and the
// arithmetic of its policy. decide.ts records decisions, and instances.ts
// folds the round from the log (I4). Every function is pure (I6).
//
// Issue #317, S20, WF-6, ADR 0037: a step with parts has one round that holds
// a round for each part that applies. The step waits for "all" of its parts,
// so `required` and `approvals` of the whole count parts, and the people it
// waits for are the ones of the parts that have not approved.

import type { FlowStep, JsonValue, StepCompletion } from './definition.js'
import type { Assignee, Instance } from './instance.js'
import type { ActorId } from './operation.js'
import { partsOf, type SkippedPart } from './parts.js'
import { mainOutcome } from './transitions.js'

/** The policy of a group step (AS-7). A step that its first claimant completes has none. */
export type GroupCompletion = Exclude<StepCompletion, 'first'>

/** One decision on a group step (AS-7): one for each decider. */
export type Decision = {
  readonly actor: ActorId
  /** The decider whose decision it is, when the actor stood in for them (AS-8). */
  readonly standsFor?: ActorId
  /** The part that the person decided for (WF-6); a person in two parts has a decision in each. */
  readonly part?: string
  readonly outcome: string
  readonly comment?: string
  readonly at: number
}

/** One round of a group step (ADR 0017): from the entry of the step until an event closes it. */
export type GroupRound = {
  readonly completion: GroupCompletion
  /** The outcome that counts toward the policy. */
  readonly approves: string
  /** Who must decide (I13): resolved at the entry, then changed only by a reassign, an escalation or a deprovision. */
  readonly deciders: readonly ActorId[]
  /** In log order. A decision stays when its author later leaves the set. */
  readonly decisions: readonly Decision[]
  /** The instance version at the entry (I5): a view from before it is stale. */
  readonly since: number
  readonly closed?: boolean
  /** The parts of the step, in its order (WF-6); absent for a step without parts. */
  readonly parts?: readonly PartRound[]
}

/** One part of a round (WF-6): who decides on it, or why it does not apply. */
export type PartRound = {
  readonly key: string
  readonly completion: GroupCompletion
  readonly deciders: readonly ActorId[]
  /** The condition that left the part out when the instance entered the step (I13). */
  readonly condition?: JsonValue
}

/**
 * The group policy of a step, or undefined when the first claimant completes it
 * (AS-2, AS-7). A step with parts waits for all of them (WF-6).
 */
export function groupCompletionOf(step: FlowStep | undefined): GroupCompletion | undefined {
  if (step?.parts !== undefined) return 'all'
  return step?.completion === undefined || step.completion === 'first' ? undefined : step.completion
}

/** The outcome that approves (ADR 0017): `approve` when the step lists it, else the first one listed. */
export function approvingOutcome(step: FlowStep): string {
  return mainOutcome(step)
}

/** The people that the targets of one step resolved to, each once, in resolution order. */
export function decidersOf(assignees: readonly Assignee[], step: string): readonly ActorId[] {
  return [
    ...new Set(assignees.filter((entry) => entry.step === step).flatMap((entry) => entry.members)),
  ]
}

/**
 * Open the round of a step that the instance enters at `since`; undefined for a
 * step with no group policy. `skipped` are the parts that do not apply (WF-6).
 */
export function openRound(
  step: FlowStep,
  assignees: readonly Assignee[],
  since: number,
  skipped: readonly SkippedPart[] = []
): GroupRound | undefined {
  const completion = groupCompletionOf(step)
  if (completion === undefined) return undefined
  const parts = partsOf(step).map(({ key, completion = 'first' }): PartRound => {
    const out = skipped.find((one) => one.part === key)
    return {
      key,
      // One person of the part is enough when it sets no policy.
      completion: completion === 'first' ? { count: 1 } : completion,
      deciders:
        out === undefined
          ? decidersOf(
              assignees.filter((entry) => entry.part === key),
              step.key
            )
          : [],
      ...(out === undefined ? {} : { condition: out.condition }),
    }
  })
  return {
    completion,
    approves: approvingOutcome(step),
    deciders: decidersOf(assignees, step.key),
    decisions: [],
    since,
    ...(parts.length === 0 ? {} : { parts }),
  }
}

/** The instance with the round of the step it just entered (I13), or unchanged for another step. */
export function enterRound<T extends Instance>(
  instance: T,
  step: FlowStep | undefined,
  skipped: readonly SkippedPart[] = []
): T {
  if (step === undefined) return instance
  const round = openRound(step, instance.assignees, instance.version ?? 0, skipped)
  return round === undefined ? instance : withRound(instance, step.key, round)
}

/** The instance with one step's round replaced. */
export function withRound<T extends Instance>(instance: T, step: string, round: GroupRound): T {
  return { ...instance, rounds: { ...instance.rounds, [step]: round } }
}

/** The open round of the current step; undefined when the current step is no group step. */
export function currentRound(instance: Instance): GroupRound | undefined {
  if (instance.currentStep === undefined) return undefined
  const round = instance.rounds?.[instance.currentStep]
  return round?.closed === true ? undefined : round
}

/** The decider that a decision counts for: a stand-in decides for the person who is away (AS-8). */
export function deciderOf(decision: Decision): ActorId {
  return decision.standsFor ?? decision.actor
}

/** The keys of the parts that apply, in the order of the step (WF-6); none for a step without parts. */
export function applyingParts(round: GroupRound): readonly string[] {
  return (round.parts ?? []).flatMap((part) => (part.condition === undefined ? [part.key] : []))
}

/** One part of a round as a round of its own (WF-6): a part is a group step inside the step. */
export function roundOfPart(round: GroupRound, key: string): GroupRound {
  const part = round.parts?.find((one) => one.key === key)
  return {
    completion: part?.completion ?? { count: 1 },
    approves: round.approves,
    deciders: part?.deciders ?? [],
    decisions: round.decisions.filter((decision) => decision.part === key),
    since: round.since,
    ...(round.closed === undefined ? {} : { closed: round.closed }),
  }
}

/** The rounds of the parts that apply. */
function partRounds(round: GroupRound): readonly GroupRound[] {
  return applyingParts(round).map((key) => roundOfPart(round, key))
}

/** Everyone who counts: the deciders, and those who decided and then left the set. */
function participants(round: GroupRound): number {
  return new Set([...round.deciders, ...round.decisions.map(deciderOf)]).size
}

/** How many approvals the round needs (AS-7), or how many parts (WF-6). */
export function requiredOf(round: GroupRound): number {
  if (round.parts !== undefined) return applyingParts(round).length
  return round.completion === 'all' ? participants(round) : round.completion.count
}

/** How many approvals the round has, or how many parts have approved (WF-6). */
export function approvalsOf(round: GroupRound): number {
  if (round.parts !== undefined) return partRounds(round).filter(isMet).length
  return round.decisions.filter((decision) => decision.outcome === round.approves).length
}

/**
 * The deciders who have not decided (SE-3), in the order of the set. A part
 * that has approved waits for nobody, also when some of its people did not
 * decide (WF-6).
 */
export function pendingOf(round: GroupRound): readonly ActorId[] {
  if (round.closed === true) return []
  if (round.parts === undefined) {
    return round.deciders.filter((person) => !hasDecided(round, person))
  }
  const open = partRounds(round).filter((part) => !isMet(part))
  return [...new Set(open.flatMap(pendingOf))]
}

/** The parts that nobody has finished yet (WF-6), in the order of the step. */
export function waitingParts(round: GroupRound): readonly string[] {
  if (round.closed === true) return []
  return applyingParts(round).filter((key) => !isMet(roundOfPart(round, key)))
}

/** The parts that wait for the decision of a person (WF-6), in the order of the step. */
export function partsWaitingFor(round: GroupRound, person: ActorId): readonly string[] {
  if (round.closed === true) return []
  return applyingParts(round).filter((key) => {
    const part = roundOfPart(round, key)
    return !isMet(part) && pendingOf(part).includes(person)
  })
}

/** Whether a person has a decision in the round, by themselves or through a stand-in. */
export function hasDecided(round: GroupRound, person: ActorId): boolean {
  return round.decisions.some((decision) => deciderOf(decision) === person)
}

/** Whether a person decided in the round for somebody else, so that they count no second time (AS-8). */
export function stoodInRound(round: GroupRound, person: ActorId): boolean {
  return round.decisions.some(
    (decision) => decision.actor === person && decision.standsFor !== undefined
  )
}

/** Whether the policy is met (AS-7): with parts, whether each one that applies has approved. */
export function isMet(round: GroupRound): boolean {
  const required = requiredOf(round)
  return required > 0 && approvalsOf(round) >= required
}

/**
 * Whether too few people are left to meet the policy, so the task is Unroutable
 * (I10). One part that nobody can decide on is enough (WF-6).
 */
export function isShort(round: GroupRound): boolean {
  if (round.parts !== undefined) return shortParts(round).length > 0
  const people = participants(round)
  return round.completion === 'all' ? people === 0 : people < round.completion.count
}

/**
 * Whether an open round has nobody who can complete it (I10): too few people are
 * left, or everyone who is left has decided and no event closed it, as after the
 * undo of a completion that the directory made (ADR 0017).
 */
export function isStuck(round: GroupRound): boolean {
  return round.closed !== true && (isShort(round) || pendingOf(round).length === 0)
}

/** The parts that too few people can decide on (I10, WF-6). */
export function shortParts(round: GroupRound): readonly string[] {
  return applyingParts(round).filter((key) => isShort(roundOfPart(round, key)))
}

/** The parts that have approved (WF-6), in the order of the step. */
export function approvedParts(round: GroupRound): readonly string[] {
  return applyingParts(round).filter((key) => isMet(roundOfPart(round, key)))
}

/** The round with one more decision, in log order. */
export function withDecision(round: GroupRound, decision: Decision): GroupRound {
  return { ...round, decisions: [...round.decisions, decision] }
}

/**
 * The instance with the open round of one step closed (ADR 0017), by a last
 * decision or, with none, because the set of deciders changed. Unchanged when
 * the step has no open round.
 */
export function closeRound<T extends Instance>(instance: T, step: string, last?: Decision): T {
  const round = instance.rounds?.[step]
  if (round === undefined || round.closed === true) return instance
  const decided = last === undefined ? round : withDecision(round, last)
  return withRound(instance, step, { ...decided, closed: true })
}

/**
 * The round with people added and removed. An added person joins at the end, and
 * nobody is in it twice: who decided for another person there does not join.
 * With `part`, only that part changes (WF-6); without it, a removed person
 * leaves every part.
 */
export function withDeciders(
  round: GroupRound,
  change: {
    readonly add?: readonly ActorId[]
    readonly remove?: ActorId
    readonly part?: string
  }
): GroupRound {
  const { add = [], remove, part } = change
  const next = (own: GroupRound): readonly ActorId[] => [
    ...new Set([
      ...own.deciders.filter((person) => person !== remove),
      ...add.filter((person) => !stoodInRound(own, person)),
    ]),
  ]
  if (round.parts === undefined) return { ...round, deciders: next(round) }
  const parts = round.parts.map((one) =>
    one.condition === undefined && (part === undefined || part === one.key)
      ? { ...one, deciders: next(roundOfPart(round, one.key)) }
      : one
  )
  return { ...round, parts, deciders: [...new Set(parts.flatMap(({ deciders }) => deciders))] }
}

/** Where one part of a step stands (WF-6). */
export type PartStanding =
  | 'waiting'
  | 'approved'
  /** Its people chose the outcome that closed the step. */
  | 'decided'
  /** The step closed before the part had approved. */
  | 'closed'
  /** It does not apply to the request. */
  | 'skipped'

/** One part of a round in one record, which a list reads without the log (I4, VT-7). */
export type PartState = {
  readonly key: string
  readonly state: PartStanding
  readonly condition?: JsonValue
  readonly required: number
  readonly approvals: number
  /** Who may still decide on it. */
  readonly pending: readonly ActorId[]
  /** Who decided on it, for themselves or for somebody else: nobody does it twice (AS-8). */
  readonly decided?: readonly ActorId[]
  /** Too few people can decide on it (I10). */
  readonly unroutable?: true
}

/** The state of each part of a round, in the order of the step (WF-6). */
export function partStates(round: GroupRound): readonly PartState[] {
  return (round.parts ?? []).map(({ key, condition }): PartState => {
    const part = roundOfPart(round, key)
    if (condition !== undefined) {
      return { key, state: 'skipped', condition, required: 0, approvals: 0, pending: [] }
    }
    const met = isMet(part)
    const other = part.decisions.some((decision) => decision.outcome !== round.approves)
    const open = round.closed === true ? (other ? 'decided' : 'closed') : 'waiting'
    return {
      key,
      state: met && !other ? 'approved' : open,
      required: requiredOf(part),
      approvals: approvalsOf(part),
      pending: met ? [] : pendingOf(part),
      ...(part.decisions.length === 0 ? {} : { decided: part.decisions.map(({ actor }) => actor) }),
      ...(round.closed !== true && !met && isShort(part) ? { unroutable: true } : {}),
    }
  })
}
