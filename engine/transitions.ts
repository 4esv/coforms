// S18, WF-1, WF-2, WF-3, ADR 0018, I6: where an outcome leads.
//
// A step may map an outcome that it lists to the next step, to a named step or
// to an end with a result. An outcome with no entry goes to the next step,
// whatever its name is, so a published version keeps its meaning (DF-2). This
// module holds the setting, its rules at push and the graph that they need.
// Every function is pure (I6).

import type { FlowDefinition, FlowStep } from './definition.js'
import { partWarnings } from './parts.js'

/** The outcome that sends an instance back to a step that the person names (WF-3). */
export const SEND_BACK_OUTCOME = 'send_back'

/** The result that CoForms knows as a refusal (ADR 0018); any other word is shown as written. */
export const REJECTED = 'rejected'

/** Where one outcome leads (WF-2, ADR 0018): exactly one of `next`, `to` and `end`. */
export type Transition = {
  readonly next?: true
  /** The key of a later step, or of an earlier one, which makes it a send back (WF-3). */
  readonly to?: string
  /** The result of an instance that this outcome ends. */
  readonly end?: string
  /** The person who chooses the outcome must say why. */
  readonly comment?: 'required'
}

/** The transitions of one step, by outcome (WF-2). */
export type Transitions = Readonly<Record<string, Transition>>

/** A transition of an outcome, resolved in its flow. */
export type Destination =
  | { readonly kind: 'next' }
  | { readonly kind: 'forward' | 'back'; readonly step: FlowStep }
  | { readonly kind: 'end'; readonly result: string }

const RESULT = /^[a-z][a-z0-9_-]{0,39}$/

/** The entry of one outcome; undefined when it goes to the next step by default. */
export function transitionOf(step: FlowStep | undefined, outcome: string): Transition | undefined {
  const map = step?.transitions
  return map !== undefined && Object.hasOwn(map, outcome) ? map[outcome] : undefined
}

/** Where an outcome of a step leads (WF-2). A step that the flow does not have leads to the next one. */
export function destinationOf(
  definition: FlowDefinition,
  stepKey: string,
  outcome: string
): Destination {
  const from = definition.steps.findIndex((step) => step.key === stepKey)
  const transition = transitionOf(definition.steps[from], outcome)
  if (transition?.end !== undefined) return { kind: 'end', result: transition.end }
  const to = definition.steps.findIndex((step) => step.key === transition?.to)
  const step = definition.steps[to]
  if (transition?.to === undefined || step === undefined) return { kind: 'next' }
  return { kind: to < from ? 'back' : 'forward', step }
}

/** Read the optional `transitions` of a step (WF-2). `outcomes` are the ones that the step lists. */
export function readTransitions(
  body: unknown,
  key: string,
  outcomes: readonly string[] | undefined
): Transitions | undefined {
  if (body === undefined) return undefined
  if (!isRecord(body)) {
    throw new Error(
      `flow definition: the transitions of step ${key} must be an object of outcomes (WF-2)`
    )
  }
  const read = Object.entries(body).map(([outcome, value]) => {
    if (outcome === SEND_BACK_OUTCOME) {
      throw new Error(
        `flow definition: step ${key} cannot set where ${SEND_BACK_OUTCOME} leads, because the person names the step (WF-3)`
      )
    }
    if (outcomes?.includes(outcome) !== true) {
      throw new Error(
        `flow definition: step ${key} says where the outcome ${outcome} leads and does not list it (WF-2)`
      )
    }
    return [outcome, readTransition(value, `the outcome ${outcome} of step ${key}`)] as const
  })
  // An empty map says nothing, so the canonical file has none (I9).
  return read.length === 0 ? undefined : Object.fromEntries(read)
}

function readTransition(body: unknown, what: string): Transition {
  const fail = (why: string): never => {
    throw new Error(`flow definition: ${what} ${why} (WF-2)`)
  }
  if (!isRecord(body)) return fail('must lead to next, to or end')
  const unknown = Object.keys(body).find((name) => !['next', 'to', 'end', 'comment'].includes(name))
  if (unknown !== undefined) return fail(`has an unknown setting: ${unknown}`)
  const { next, to, end, comment } = body
  if ([next, to, end].filter((value) => value !== undefined).length !== 1) {
    return fail('must lead to exactly one of next, to and end')
  }
  if (comment !== undefined && comment !== 'required')
    return fail('has a comment that is not "required"')
  const asks: Pick<Transition, 'comment'> = comment === undefined ? {} : { comment }
  if (next !== undefined)
    return next === true ? { next, ...asks } : fail('has a next that is not true')
  if (to !== undefined) {
    return typeof to === 'string' && to !== '' ? { to, ...asks } : fail('must name a step in to')
  }
  if (typeof end !== 'string' || !RESULT.test(end)) {
    return fail(
      'must end with a result of 1 to 40 characters: a lower-case letter, then a-z, 0-9, _ or -'
    )
  }
  return { end, ...asks }
}

/**
 * Check the transitions of a whole flow (WF-2): each named step exists and is
 * another one, the request form has none, a group step does not send its
 * approval back, and every step has a chain of outcomes that reaches an end.
 */
export function checkTransitions(steps: readonly FlowStep[]): void {
  if (steps.every((step) => step.transitions === undefined)) return
  const [form] = steps
  if (form?.transitions !== undefined) {
    throw new Error(
      `flow definition: step ${form.key} is the request form, which is submitted, so its outcomes cannot lead elsewhere (WF-2)`
    )
  }
  const keys = steps.map((step) => step.key)
  steps.forEach((step, index) => {
    for (const [outcome, { to }] of Object.entries(step.transitions ?? {})) {
      if (to === undefined) continue
      const what = `flow definition: the outcome ${outcome} of step ${step.key}`
      if (!keys.includes(to)) {
        throw new Error(`${what} leads to a step that the flow does not have: ${to} (WF-2)`)
      }
      if (to === step.key) throw new Error(`${what} leads back to the step itself (WF-2)`)
      if (keys.indexOf(to) < index && outcome === approvalOf(step)) {
        throw new Error(
          `${what} completes the group step, so it cannot lead to an earlier step (AS-7)`
        )
      }
    }
  })
  const stuck = stepsWithoutEnd(steps)[0]
  if (stuck !== undefined) {
    throw new Error(
      `flow definition: no outcome of step ${stuck} ever leads to an end, so a submission could never finish (WF-2)`
    )
  }
}

/** The outcome that meets the policy of a group step (ADR 0017); undefined for any other step. */
function approvalOf(step: FlowStep): string | undefined {
  const one = step.completion === undefined || step.completion === 'first'
  if (one && step.parts === undefined) return undefined
  return mainOutcome(step)
}

/** The outcome that a step is for: `approve` when it lists it, else the first one listed. */
export function mainOutcome(step: FlowStep): string {
  const outcomes = step.outcomes ?? []
  return outcomes.includes('approve') ? 'approve' : (outcomes[0] ?? 'approve')
}

/**
 * The steps that no chain of outcomes leads out of. A send back that a person
 * chooses is no way to the end, and no skip condition is assumed to hold.
 */
function stepsWithoutEnd(steps: readonly FlowStep[]): readonly string[] {
  const position = new Map(steps.map((step, index) => [step.key, index]))
  const leads = steps.map((step, index) => {
    const named = (step.outcomes ?? []).filter((outcome) => outcome !== SEND_BACK_OUTCOME)
    // A step that lists no outcome goes on, as it did before transitions.
    if (named.length === 0) return [index + 1]
    return named.map((outcome) => {
      const transition = transitionOf(step, outcome)
      if (transition?.end !== undefined) return steps.length
      return transition?.to === undefined ? index + 1 : (position.get(transition.to) ?? index + 1)
    })
  })
  const ends = new Set([steps.length])
  for (let grew = true; grew; ) {
    grew = false
    leads.forEach((to, index) => {
      if (ends.has(index) || !to.some((next) => ends.has(next))) return
      ends.add(index)
      grew = true
    })
  }
  return steps.filter((_, index) => !ends.has(index)).map((step) => step.key)
}

/** Everything that a valid flow may not mean: `flow validate` and `flow push` print it. */
export function flowWarnings(definition: FlowDefinition): readonly string[] {
  return [...transitionWarnings(definition), ...partWarnings(definition.steps)]
}

/**
 * What a valid flow may not mean (WF-2, ADR 0018): a `reject` with no entry
 * goes on to the next step, or ends as completed on the last one.
 */
export function transitionWarnings(definition: FlowDefinition): readonly string[] {
  return definition.steps.flatMap((step, index) => {
    if (index === 0 || step.outcomes?.includes('reject') !== true) return []
    if (transitionOf(step, 'reject') !== undefined) return []
    const next = definition.steps[index + 1]
    const effect =
      next === undefined
        ? 'a rejected submission ends as completed'
        : `a rejected submission goes on to step ${next.key}`
    return [
      `step ${step.key}: ${effect}; set "transitions": { "reject": { "end": "${REJECTED}" } }, or { "next": true } if you mean it (WF-2)`,
    ]
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
