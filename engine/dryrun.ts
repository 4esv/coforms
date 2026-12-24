// Issue #264, DR-1, DR-3, DR-4, DR-5, S05, S08, S12, I6, I7: the dry run of
// a definition. It routes the data through the steps as a submit would,
// names the steps a condition skipped with the condition, resolves who each
// active step goes to and why (the target and its members, AS-1), previews
// the assignment emails of the first step after the request form as the
// inbox a live submit would fill (DR-3), and, with the simulated clock moved
// forward, the reminders and the escalation that the first step fires by
// then (DR-4). It is pure and deterministic (I6): it reads the injected
// directory and the given time, writes no event and sends nothing (A6).
// Issue #88, DR-2, I7: what the reads answered fills the form, the calls that
// read are named so the server can run them, and every other call is captured
// as what would have been sent.

import type { ConditionData } from './condition.js'
import { callEntries } from './connector.js'
import type { FlowDefinition, FlowStep, JsonValue } from './definition.js'
import { type GroupCompletion, isShort, openRound, pendingOf, requiredOf } from './group.js'
import type { Assignee } from './instance.js'
import type { ActorId } from './operation.js'
import type { OutboxEntry } from './outbox.js'
import { type ScheduledTimer, timerEntriesFor, timersOfStep } from './reminders.js'
import { resolveAssignees, type TargetResolver } from './routing.js'
import { type Sources, sourcedDefaults, withSources } from './sources.js'
import { assignmentEmails } from './submission.js'
import { type OutcomeRoute, outcomeRoutes, type SkippedStep, walk } from './workflow.js'

/** What a dry run needs (DR-1): the definition, the data, who runs it, the directory and the clock. */
export type DryRunOptions = {
  readonly definition: FlowDefinition
  readonly data: ConditionData
  /** The person the run acts as: the starter of the request (DR-5 when it is not the requester). */
  readonly actor: ActorId
  readonly resolve: TargetResolver
  /** The simulated time the run starts at (I6). */
  readonly now: number
  /** How far the simulated clock moves forward after the start, in milliseconds (DR-4). */
  readonly advanceMs?: number
  /** The instance id the timers are keyed by (I3); the default names the dry run. */
  readonly instanceId?: string
  /** What the reads of the request form answered (FM-6). */
  readonly sources?: Sources
  /** Whether a call name names a `read` operation. Absent, every call is a write (I7). */
  readonly isRead?: (operation: string) => boolean
}

/** One connector call that the run reaches, with what it would send (DR-2). */
export type DryRunCall = {
  readonly operation: string
  readonly step: string
  readonly params: Readonly<Record<string, JsonValue>>
  /** The outcomes that make the call; absent, every completion of the step makes it. */
  readonly outcomes?: readonly string[]
}

/** One timer of the first step, and whether the moved clock fired it (DR-4). */
export type DryRunTimer = {
  readonly step: string
  readonly kind: ScheduledTimer['kind']
  readonly fireAt: number
  readonly fired: boolean
}

export type DryRunResult = {
  readonly route: {
    readonly active: readonly string[]
    readonly skipped: readonly SkippedStep[]
  }
  /** Who each active step resolves to, and through which target (S08, AS-1). */
  readonly assignees: readonly Assignee[]
  /** The step a submit routes to: the first active step after the request form. */
  readonly next?: string
  /** The preview inbox (DR-3): the assignment emails of the next step, then the timer emails the clock fired. */
  readonly intents: readonly OutboxEntry[]
  readonly timers: readonly DryRunTimer[]
  /** The calls that read: the server runs them (DR-2). */
  readonly reads: readonly DryRunCall[]
  /** The calls that write: captured, never made (DR-2, I7). */
  readonly writes: readonly DryRunCall[]
  /** The policy of each active group step (AS-7); absent when the flow has none. */
  readonly completions?: readonly DryRunCompletion[]
  /** Where each outcome of each active step leads (WF-2, ADR 0018); absent when no step lists one. */
  readonly outcomes?: readonly OutcomeRoute[]
}

/** The policy of one group step in a dry run, and who must decide (AS-7, I7). */
export type DryRunCompletion = {
  readonly step: string
  readonly completion: GroupCompletion
  /** How many approvals the step needs. */
  readonly required: number
  readonly deciders: readonly ActorId[]
  /** Whether too few people resolve to meet the policy, so a live run is Unroutable (I10). */
  readonly unroutable: boolean
}

/**
 * The calls of the active steps. The request form completes by its submit,
 * which has no outcome. A later step's calls are all named, each with the
 * outcomes that make it, and its person is the first one it resolves to.
 */
function callsOf(
  active: readonly FlowStep[],
  values: ConditionData,
  assignees: readonly Assignee[],
  actor: ActorId
): readonly DryRunCall[] {
  return active.flatMap((step, index) =>
    (step.calls ?? []).flatMap(({ outcomes, ...call }) => {
      if (index === 0 && outcomes !== undefined) return []
      const person = assignees.find((entry) => entry.step === step.key)?.members[0]
      const [entry] = callEntries(
        { ...step, calls: [call] },
        { instanceId: undefined, values, user: index === 0 ? actor : (person ?? actor) }
      )
      if (entry === undefined) return []
      return [
        {
          operation: entry.operation,
          step: step.key,
          params: entry.payload.params as Readonly<Record<string, JsonValue>>,
          ...(outcomes === undefined ? {} : { outcomes }),
        },
      ]
    })
  )
}

/** The value of a field as a condition reads it. */
function dataOf(values: ConditionData): Record<string, JsonValue> {
  return values as Record<string, JsonValue>
}

export function dryRun(options: DryRunOptions): DryRunResult {
  const { resolve, sources = {}, isRead = () => false } = options
  const definition = withSources(options.definition, sources)
  const [request] = definition.steps
  // A read default stands where the run's data names no value, as at a start.
  const data: ConditionData = {
    ...sourcedDefaults(request, sources),
    ...options.data,
  }
  const { active, skipped } = walk(definition, data)
  const outcomes = outcomeRoutes(definition, active, data)
  const assignees = active.flatMap((step) => resolveAssignees(step, resolve))
  const rounds = active.flatMap((step) => {
    const round = openRound(step, assignees, 0)
    return round === undefined ? [] : [{ step: step.key, round }]
  })
  const next = active[1]
  const nextAssignees =
    next === undefined ? [] : assignees.filter((entry) => entry.step === next.key)
  const intents: OutboxEntry[] = next === undefined ? [] : [...assignmentEmails(nextAssignees)]
  const timers: DryRunTimer[] = []
  if (next !== undefined) {
    const to = nextAssignees.flatMap((entry) => entry.members)[0]
    const scheduled = timersOfStep(next, {
      instance: options.instanceId ?? 'dry-run',
      since: options.now,
      ...(to === undefined ? {} : { to }),
    })
    const until = options.now + (options.advanceMs ?? 0)
    for (const timer of scheduled) {
      const fired = (options.advanceMs ?? 0) > 0 && timer.fireAt <= until
      timers.push({ step: next.key, kind: timer.kind, fireAt: timer.fireAt, fired })
      const round = rounds.find((entry) => entry.step === next.key)?.round
      if (fired) {
        // A live timer writes to each person the group step waits for (AS-7).
        intents.push(
          ...(round === undefined ? [timer.entry] : timerEntriesFor(timer.entry, pendingOf(round)))
        )
      }
    }
  }
  const calls = callsOf(active, data, assignees, options.actor)
  return {
    reads: calls.filter((call) => isRead(call.operation)),
    writes: calls.filter((call) => !isRead(call.operation)),
    route: { active: active.map((step) => step.key), skipped },
    assignees,
    ...(next === undefined ? {} : { next: next.key }),
    intents,
    timers,
    ...(outcomes.length === 0 ? {} : { outcomes }),
    ...(rounds.length === 0
      ? {}
      : {
          completions: rounds.map(({ step, round }) => ({
            step,
            completion: round.completion,
            required: requiredOf(round),
            deciders: round.deciders,
            unroutable: isShort(round),
          })),
        }),
  }
}
