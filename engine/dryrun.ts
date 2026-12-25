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

import type { Absence } from './absence.js'
import { taskEmails } from './action.js'
import type { ConditionData } from './condition.js'
import { callEntries } from './connector.js'
import type { FlowDefinition, FlowStep, JsonValue } from './definition.js'
import type { FieldError } from './fields.js'
import {
  applyingParts,
  type GroupCompletion,
  type GroupRound,
  isShort,
  openRound,
  requiredOf,
  roundOfPart,
} from './group.js'
import type { Assignee } from './instance.js'
import type { ActorId } from './operation.js'
import type { OutboxEntry } from './outbox.js'
import type { SkippedPart } from './parts.js'
import { type ScheduledTimer, timerMails, timersOfParts } from './reminders.js'
import { resolveAssignees, type TargetResolver } from './routing.js'
import { type Sources, sourcedDefaults, withSources } from './sources.js'
import { type AwayOn, awayOnStep, withStandIns } from './standing.js'
import { submitRefusal } from './submission.js'
import {
  type OutcomeRoute,
  outcomeRoutes,
  type SkippedStep,
  skippedPartsOf,
  walk,
} from './workflow.js'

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
  /** The owner of the form, who hears of a step on which nobody can act (I10); absent is the actor. */
  readonly owner?: ActorId
  /** What the reads of the request form answered (FM-6). */
  readonly sources?: Sources
  /** The slug of the form, which an absence may name (AS-8). */
  readonly flow?: string
  /** The absences on the log. The simulated clock says which of them run (DR-4, AS-8). */
  readonly awayAt?: (at: number) => readonly Absence[]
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
  /** The part of the step that the timer belongs to (WF-6). */
  readonly part?: string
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
  /** The people of the steps who are away at the simulated time, with who stands in (AS-8); absent when nobody is. */
  readonly away?: readonly DryRunAway[]
  /** Why a live submit of the data would be refused, by field (FM-4, I7); absent when the form takes it. */
  readonly refused?: { readonly error: string; readonly errors: readonly FieldError[] }
}

/** One person whom a step waits for by name and who is away (AS-8). */
export type DryRunAway = {
  readonly step: string
  readonly person: ActorId
  readonly standIn: ActorId
  readonly until: number
  /** False when the stand-in may not act on this request: they started it or decide on it themselves. */
  readonly acts: boolean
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
  /** Each part of the step (WF-6); absent on a step without parts. `required` then counts parts. */
  readonly parts?: readonly DryRunPart[]
}

/** One part of a step in a dry run (S20): who would decide, or the condition that leaves it out. */
export type DryRunPart = {
  readonly key: string
  readonly completion: GroupCompletion
  readonly required: number
  readonly deciders: readonly ActorId[]
  readonly unroutable: boolean
  readonly condition?: JsonValue
}

/** The parts of a round for a dry run, in the order of the step (WF-6). */
function dryRunParts(round: GroupRound): Pick<DryRunCompletion, 'parts'> {
  if (round.parts === undefined) return {}
  return {
    parts: round.parts.map(({ key, completion, condition }) => {
      const part = roundOfPart(round, key)
      const applies = condition === undefined
      return {
        key,
        completion,
        required: applies ? requiredOf(part) : 0,
        deciders: part.deciders,
        unroutable: applies && isShort(part),
        ...(applies ? {} : { condition }),
      }
    }),
  }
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
  const out = new Map<string, readonly SkippedPart[]>(
    active.map((step) => [step.key, skippedPartsOf(step, data)])
  )
  const assignees = active.flatMap((step) => resolveAssignees(step, resolve, out.get(step.key)))
  const rounds = active.flatMap((step) => {
    const round = openRound(step, assignees, 0, out.get(step.key))
    return round === undefined ? [] : [{ step: step.key, round }]
  })
  const next = active[1]
  const nextAssignees =
    next === undefined ? [] : assignees.filter((entry) => entry.step === next.key)
  const awayAt = options.awayAt ?? (() => [])
  const on = (at: number): AwayOn => ({
    away: awayAt(at),
    flow: options.flow ?? '',
    starter: options.actor,
  })
  const intents: OutboxEntry[] =
    next === undefined
      ? []
      : [...taskEmails(next, nextAssignees, options.owner ?? options.actor, on(options.now))]
  const timers: DryRunTimer[] = []
  if (next !== undefined) {
    const to = nextAssignees.flatMap((entry) => entry.members)[0]
    const round = rounds.find((entry) => entry.step === next.key)?.round
    const scheduled = timersOfParts(
      next,
      {
        instance: options.instanceId ?? 'dry-run',
        since: options.now,
        ...(to === undefined ? {} : { to }),
      },
      round === undefined ? [] : applyingParts(round)
    )
    const until = options.now + (options.advanceMs ?? 0)
    for (const timer of scheduled) {
      const fired = (options.advanceMs ?? 0) > 0 && timer.fireAt <= until
      const part =
        typeof timer.entry.payload.part === 'string' ? timer.entry.payload.part : undefined
      timers.push({
        step: next.key,
        ...(part === undefined ? {} : { part }),
        kind: timer.kind,
        fireAt: timer.fireAt,
        fired,
      })
      if (fired) {
        // A live timer writes to each person the group step waits for (AS-7).
        const mails = timerMails(timer.entry, round)
        intents.push(...withStandIns(mails, nextAssignees, round !== undefined, on(timer.fireAt)))
      }
    }
  }
  const calls = callsOf(active, data, assignees, options.actor)
  const later = on(options.now + (options.advanceMs ?? 0))
  const away = active.slice(1).flatMap((step) => awayOnStep(step, assignees, later))
  const refused = submitRefusal(definition, data, options.actor)
  return {
    ...(refused === undefined ? {} : { refused }),
    reads: calls.filter((call) => isRead(call.operation)),
    writes: calls.filter((call) => !isRead(call.operation)),
    route: { active: active.map((step) => step.key), skipped },
    assignees,
    ...(next === undefined ? {} : { next: next.key }),
    intents,
    timers,
    ...(outcomes.length === 0 ? {} : { outcomes }),
    ...(away.length === 0 ? {} : { away }),
    ...(rounds.length === 0
      ? {}
      : {
          completions: rounds.map(({ step, round }) => ({
            step,
            completion: round.completion,
            required: requiredOf(round),
            deciders: round.deciders,
            unroutable: isShort(round),
            ...dryRunParts(round),
          })),
        }),
  }
}
