// Issue #42, S05, WF-1, FM-5, I6, I7, I14: the skip decision and the run path.
//
// WF-1: a step carries an optional skip condition, a JSON Logic expression
// (FM-5). When the condition is true the instance advances past the step, and
// the timeline records the skip (S05). The decision is a pure function of the
// step and the instance data (I6): it reads no clock, no random source and no
// I/O. One run path serves both the dry run and the live run (I7): it decides
// the same route for the same definition and data, and only the side-effect
// sink differs. A live run commits one `step.skipped@1` operation per skipped
// step, attributed to the actor who advanced the flow (I14); a dry run writes
// no event and reports the same route and the same skips as intents.

import type { State } from './apply.js'
import { type ConditionData, holds, partSkipName, RuleFailed, skipName } from './condition.js'
import type { FlowDefinition, FlowStep, JsonValue } from './definition.js'
import type { ActorId } from './operation.js'
import type { OutboxEntry } from './outbox.js'
import { partsOf, type SkippedPart } from './parts.js'
import { type RunSources, runSteps, type Step } from './run.js'
import { withSharedFuel } from './sandbox.js'
import {
  destinationOf,
  mainOutcome,
  REJECTED,
  SEND_BACK_OUTCOME,
  transitionOf,
} from './transitions.js'

/** The versioned event type of a skip (S05, WF-1). */
export const STEP_SKIPPED = 'step.skipped@1'

/** One step that the route leaves out: a condition skips it (S05), or an outcome passes over it (WF-2). */
export type SkippedStep = {
  readonly step: string
  readonly condition?: JsonValue
  /** The outcome that named a later step (ADR 0018); absent when a condition skipped the step. */
  readonly outcome?: string
}

/** Where an instance goes from a step (WF-1, WF-2). */
export type Route = {
  /** The step it enters; absent when the instance is done. */
  readonly step: FlowStep | undefined
  readonly skipped: readonly SkippedStep[]
  /** The result of an outcome that ends the instance (ADR 0018). */
  readonly result?: string
  /** The outcome names an earlier step, so the move is a send back (WF-3). */
  readonly back?: true
  /** The parts of the entered step that do not apply (WF-6). */
  readonly skippedParts?: readonly SkippedPart[]
}

/** The route of a flow over one data set (WF-1, S05): the active steps and the skipped ones. */
export type FlowRoute = {
  /** The steps that run, in definition order, after the conditions are applied (WF-1). */
  readonly active: readonly string[]
  /** The steps that a condition skips, in definition order, with the condition (S05). */
  readonly skipped: readonly SkippedStep[]
}

/** The outcome of a flow run (I7): the end state, the side-effect intents and the route. */
export type FlowRun = {
  readonly state: State
  /** The side effects that the run produced, in step order (I7). */
  readonly intents: readonly OutboxEntry[]
  readonly route: FlowRoute
}

/**
 * Decide whether one step is skipped (WF-1, S05, I6): the skip condition is
 * true. A step with no condition is never skipped, and a condition that gives
 * no answer throws `RuleFailed` with its name (FM-4).
 */
export function isStepSkipped(step: FlowStep, data: ConditionData): boolean {
  return skipOf(step, data) !== undefined
}

/**
 * The condition that skips a step, or undefined when it runs. A step with parts
 * is skipped as well when none of its parts applies (S20), and the condition
 * is then all of theirs together.
 */
function skipOf(step: FlowStep, data: ConditionData): JsonValue | undefined {
  if (step.skipWhen !== undefined && holds(skipName(step), step.skipWhen, data)) {
    return step.skipWhen
  }
  const none = noPartCondition(step)
  if (none === undefined || skippedPartsOf(step, data).length < partsOf(step).length) {
    return undefined
  }
  return none
}

/** The condition under which no part of a step applies; undefined when one part always does. */
function noPartCondition(step: FlowStep): JsonValue | undefined {
  const conditions = partsOf(step).map((part) => part.skipWhen)
  if (conditions.length === 0) return undefined
  const all = conditions.filter((condition) => condition !== undefined)
  return all.length === conditions.length ? { and: all } : undefined
}

/**
 * The parts of a step that do not apply to one data set, with the condition of
 * each (WF-6, S20). A condition that gives no answer throws `RuleFailed` with
 * its name.
 */
export function skippedPartsOf(step: FlowStep, data: ConditionData): readonly SkippedPart[] {
  return partsOf(step).flatMap((part) =>
    part.skipWhen !== undefined && holds(partSkipName(step, part), part.skipWhen, data)
      ? [{ part: part.key, condition: part.skipWhen }]
      : []
  )
}

/**
 * Why a request cannot go back to a step (WF-3, WF-6): a condition of one of its
 * parts gives no answer, or no part applies, so nobody could ever decide on it.
 */
export function backRefusal(
  definition: FlowDefinition,
  toStep: string,
  data: ConditionData
): string | undefined {
  const step = definition.steps.find((candidate) => candidate.key === toStep)
  if (step?.parts === undefined) return undefined
  try {
    const skipped = withSharedFuel(() => skippedPartsOf(step, data))
    if (skipped.length < step.parts.length) return undefined
  } catch (error) {
    if (error instanceof RuleFailed) return error.message
    throw error
  }
  return `no part of step ${toStep} applies to this request, so it cannot go back there (WF-6)`
}

/**
 * The route after one step (WF-1, S05, ADR 0014): the first later step whose
 * skip condition is false, and the steps between that the route skipped, in
 * definition order, with the condition that skipped each. No later step means
 * the instance is done. A submit routes after the request form and a
 * completion routes after the completed step with this one function, so the
 * write path, the projection and the tracker cannot disagree (I4).
 *
 * An outcome may lead elsewhere (WF-2, ADR 0018): to an end, to an earlier
 * step, or to a later one. A step that an outcome names is entered whatever its
 * skip condition says, and the conditions of the steps between are not read. The
 * one exception is a step whose parts all do not apply: nobody could decide on
 * it, so the route goes on after it (WF-6).
 */
export function routeAfter(
  definition: FlowDefinition,
  stepKey: string,
  data: ConditionData,
  outcome?: string
): Route {
  const index = definition.steps.findIndex((step) => step.key === stepKey)
  const destination =
    outcome === undefined
      ? ({ kind: 'next' } as const)
      : destinationOf(definition, stepKey, outcome)
  if (destination.kind === 'end') {
    return { step: undefined, skipped: [], result: destination.result }
  }
  if (destination.kind === 'back') return { step: destination.step, skipped: [], back: true }
  const skipped: SkippedStep[] = []
  let from = index + 1
  if (destination.kind === 'forward') {
    const to = definition.steps.indexOf(destination.step)
    const passed = definition.steps.slice(from, to)
    skipped.push(...passed.map((step) => ({ step: step.key, outcome })))
    from = to
  }
  // The skip conditions of one route share one supply of fuel (FM-5).
  return withSharedFuel(() => {
    for (const step of definition.steps.slice(from)) {
      const named = destination.kind === 'forward' && step === destination.step
      const condition = skipOf(named ? { ...step, skipWhen: undefined } : step, data)
      if (condition !== undefined) {
        skipped.push({ step: step.key, condition })
        continue
      }
      const parts = skippedPartsOf(step, data)
      return { step, skipped, ...(parts.length === 0 ? {} : { skippedParts: parts }) }
    }
    return { step: undefined, skipped }
  })
}

/**
 * The route after one step, or why there is none: a skip condition that gives
 * no answer refuses the submission and names itself (FM-4, #296).
 */
export function routeOrRefusal(
  definition: FlowDefinition,
  stepKey: string,
  data: ConditionData,
  outcome?: string
): { readonly entry: Route } | { readonly refusal: string } {
  try {
    return { entry: routeAfter(definition, stepKey, data, outcome) }
  } catch (error) {
    if (error instanceof RuleFailed) return { refusal: error.message }
    throw error
  }
}

/**
 * Whether the answers of now leave out each step after the open one that has a
 * skip condition (WF-1, VT-2): `isStepSkipped`, the decision of the route, over
 * `known`, the answers that one reader may see. A condition that reads an
 * answer which the reader may not see (I8), or which nobody gave yet, has no
 * entry, and so does a TypeScript rule, because nothing tells which answers it
 * reads. A later answer can change the route. A part of a step that is not
 * reached has its entry under `step/part` (WF-6).
 */
export function comingSkips(
  definition: FlowDefinition,
  currentStep: string | undefined,
  known: ConditionData
): ReadonlyMap<string, boolean> {
  const at = definition.steps.findIndex((step) => step.key === currentStep)
  const skips = new Map<string, boolean>()
  if (at === -1) return skips
  const answer = (name: string, condition: JsonValue | undefined): boolean | undefined => {
    if (condition === undefined) return undefined
    const reads = answersOf(condition)
    if (reads === undefined || !reads.every((path) => isAnswered(known, path))) return undefined
    try {
      return holds(name, condition, known)
    } catch (error) {
      if (error instanceof RuleFailed) return undefined
      throw error
    }
  }
  for (const step of definition.steps.slice(at + 1)) {
    const parts = partsOf(step).map((part) => {
      const out = answer(partSkipName(step, part), part.skipWhen)
      if (out !== undefined) skips.set(`${step.key}/${part.key}`, out)
      return part.skipWhen === undefined ? false : out
    })
    const own = answer(skipName(step), step.skipWhen)
    // The step goes when its own condition says so, or when no part of it applies.
    const none = parts.length === 0 || parts.includes(false) ? false : parts.every(Boolean)
    if (own === true || none) skips.set(step.key, true)
    else if (own === false && !parts.includes(undefined)) skips.set(step.key, false)
  }
  return skips
}

/** The condition that a step which is not reached goes by, for a reader (VT-2). */
export function skipConditionOf(step: FlowStep): JsonValue | undefined {
  return step.skipWhen ?? noPartCondition(step)
}

/** The paths of the answers that a condition reads (FM-5); undefined when nothing tells them. */
function answersOf(condition: JsonValue): readonly string[] | undefined {
  if (typeof condition !== 'object' || condition === null) return []
  if (!Array.isArray(condition)) {
    if ('ts' in condition) return undefined
    if ('var' in condition) {
      return typeof condition.var === 'string' ? [condition.var] : undefined
    }
  }
  const parts = Object.values(condition).map(answersOf)
  return parts.includes(undefined) ? undefined : parts.flatMap((paths) => paths ?? [])
}

/** Whether somebody gave the answer at a path. */
function isAnswered(known: ConditionData, path: string): boolean {
  let value: unknown = known
  for (const part of path.split('.')) {
    if (typeof value !== 'object' || value === null || !(part in value)) return false
    value = (value as Record<string, unknown>)[part]
  }
  return value !== null && value !== undefined && value !== ''
}

/** The parts that one `skippedParts` array of an event records (WF-6); a malformed value records none. */
export function readSkippedParts(value: unknown): readonly SkippedPart[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry: unknown): readonly SkippedPart[] => {
    if (typeof entry !== 'object' || entry === null) return []
    const { part, condition } = entry as Record<string, unknown>
    if (typeof part !== 'string' || condition === undefined) return []
    return [{ part, condition: condition as JsonValue }]
  })
}

/**
 * The steps that one `skipped` array of an event records (S05, WF-2, #192). A
 * malformed or absent value records none, so a read never trusts the log.
 */
export function readSkipped(value: unknown): readonly SkippedStep[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry: unknown): readonly SkippedStep[] => {
    if (typeof entry !== 'object' || entry === null) return []
    const { step, condition, outcome } = entry as Record<string, unknown>
    if (typeof step !== 'string') return []
    if (condition !== undefined) return [{ step, condition: condition as JsonValue }]
    return typeof outcome === 'string' ? [{ step, outcome }] : []
  })
}

/**
 * The way of one data set through a flow (WF-1, S05): the steps it enters when
 * everyone says yes, and the ones it leaves out. It takes each step's main
 * outcome through `routeAfter`, the function that a live completion uses (I7).
 */
export function walk(
  definition: FlowDefinition,
  data: ConditionData
): { readonly active: readonly FlowStep[]; readonly skipped: readonly SkippedStep[] } {
  const active: FlowStep[] = []
  const skipped: SkippedStep[] = []
  // No step has an empty key, so the first route starts at the request form.
  let route: Route | undefined = routeAfter(definition, '', data)
  while (route !== undefined) {
    skipped.push(...route.skipped)
    if (route.step === undefined) break
    active.push(route.step)
    const ways: Route[] = onwardOutcomes(route.step).map((outcome) =>
      routeAfter(definition, route?.step?.key ?? '', data, outcome)
    )
    route = ways.find((way) => way.back !== true && way.result !== REJECTED)
  }
  return { active, skipped }
}

/** The outcomes of a step with the main one first; `undefined` stands for a step that lists none. */
function onwardOutcomes(step: FlowStep): readonly (string | undefined)[] {
  const listed = (step.outcomes ?? []).filter((outcome) => outcome !== SEND_BACK_OUTCOME)
  if (listed.length === 0) return [undefined]
  const main = mainOutcome(step)
  return [...new Set([main, ...listed])]
}

/** Where one outcome of a step leads for one data set (WF-2, ADR 0018), as a dry run shows it. */
export type OutcomeRoute = {
  readonly step: string
  readonly outcome: string
  readonly to?: string
  readonly back?: true
  /** The result; `done` when the outcome completes the last step. */
  readonly end?: string
  readonly comment?: 'required'
}

/** Where each outcome of these steps leads (DR-1, WF-2). `send_back` is absent: the person names its step. */
export function outcomeRoutes(
  definition: FlowDefinition,
  steps: readonly FlowStep[],
  data: ConditionData
): readonly OutcomeRoute[] {
  return steps.flatMap((step) => {
    // The request form is submitted, not decided (ADR 0014).
    if (step === definition.steps[0]) return []
    const outcomes = (step.outcomes ?? []).filter((outcome) => outcome !== SEND_BACK_OUTCOME)
    return outcomes.map((outcome): OutcomeRoute => {
      const route = routeAfter(definition, step.key, data, outcome)
      const asks = route.back === true || transitionOf(step, outcome)?.comment === 'required'
      return {
        step: step.key,
        outcome,
        ...(route.step === undefined ? { end: route.result ?? 'done' } : { to: route.step.key }),
        ...(route.back === true ? { back: true } : {}),
        ...(asks ? { comment: 'required' } : {}),
      }
    })
  })
}

/**
 * Run a flow over one data set (S05, I7). The run reads the definition's steps
 * in the order that `walk` gives them (I6). A skipped step is
 * absent from `route.active`, and its condition is in `route.skipped`. One
 * loop serves both modes (I7): a live run commits one `step.skipped@1`
 * operation per skipped step, attributed to the actor (I14), and a dry run
 * writes no event. Both modes decide the same route and produce the same
 * side-effect intents for the same definition and data (I7).
 */
export function runFlow(
  definition: FlowDefinition,
  data: ConditionData,
  sources: RunSources,
  actor: ActorId
): FlowRun {
  const { active, skipped } = walk(definition, data)
  const steps = skipped.map((skip): Step => ({ type: STEP_SKIPPED, payload: skip, actor }))
  const { state, intents } = runSteps(steps, sources)
  return { state, intents, route: { active: active.map((step) => step.key), skipped } }
}
