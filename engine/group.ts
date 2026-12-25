// Issue #293, S17, AS-7, ADR 0017, I5, I6, I10, I13: the round of a group
// step, where several people each record one decision.
//
// A step with `completion` "all" or a count opens a round when the instance
// enters it: the people its targets resolved to are the deciders, and the set
// does not follow the group afterwards. This module holds the round and the
// arithmetic of its policy. decide.ts records decisions, and instances.ts
// folds the round from the log (I4). Every function is pure (I6).

import type { FlowStep, StepCompletion } from './definition.js'
import type { Assignee, Instance } from './instance.js'
import type { ActorId } from './operation.js'
import { mainOutcome } from './transitions.js'

/** The policy of a group step (AS-7). A step that its first claimant completes has none. */
export type GroupCompletion = Exclude<StepCompletion, 'first'>

/** One decision on a group step (AS-7): one for each decider. */
export type Decision = {
  readonly actor: ActorId
  /** The decider whose decision it is, when the actor stood in for them (AS-8). */
  readonly standsFor?: ActorId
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
}

/** The group policy of a step, or undefined when the first claimant completes it (AS-2, AS-7). */
export function groupCompletionOf(step: FlowStep | undefined): GroupCompletion | undefined {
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

/** Open the round of a step that the instance enters at `since`; undefined for a step with no group policy. */
export function openRound(
  step: FlowStep,
  assignees: readonly Assignee[],
  since: number
): GroupRound | undefined {
  const completion = groupCompletionOf(step)
  if (completion === undefined) return undefined
  return {
    completion,
    approves: approvingOutcome(step),
    deciders: decidersOf(assignees, step.key),
    decisions: [],
    since,
  }
}

/** The instance with the round of the step it just entered (I13), or unchanged for another step. */
export function enterRound<T extends Instance>(instance: T, step: FlowStep | undefined): T {
  if (step === undefined) return instance
  const round = openRound(step, instance.assignees, instance.version ?? 0)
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

/** Everyone who counts: the deciders, and those who decided and then left the set. */
function participants(round: GroupRound): number {
  return new Set([...round.deciders, ...round.decisions.map(deciderOf)]).size
}

/** How many approvals the round needs (AS-7). */
export function requiredOf(round: GroupRound): number {
  return round.completion === 'all' ? participants(round) : round.completion.count
}

/** How many approvals the round has. */
export function approvalsOf(round: GroupRound): number {
  return round.decisions.filter((decision) => decision.outcome === round.approves).length
}

/** The deciders who have not decided (SE-3), in the order of the set. */
export function pendingOf(round: GroupRound): readonly ActorId[] {
  if (round.closed === true) return []
  return round.deciders.filter((person) => !hasDecided(round, person))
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

/** Whether the policy is met (AS-7). Nobody is never "all". */
export function isMet(round: GroupRound): boolean {
  const required = requiredOf(round)
  return required > 0 && approvalsOf(round) >= required
}

/** Whether too few people are left to meet the policy, so the task is Unroutable (I10). */
export function isShort(round: GroupRound): boolean {
  const people = participants(round)
  return round.completion === 'all' ? people === 0 : people < round.completion.count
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
 */
export function withDeciders(
  round: GroupRound,
  change: { readonly add?: readonly ActorId[]; readonly remove?: ActorId }
): GroupRound {
  const kept = round.deciders.filter((person) => person !== change.remove)
  const added = (change.add ?? []).filter((person) => !stoodInRound(round, person))
  return { ...round, deciders: [...new Set([...kept, ...added])] }
}
