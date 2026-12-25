// VT-3, VT-4, FM-3, I6, I8, ADR 0021: which steps and which fields of one
// submission a person has. Every read asks this one place: the submission, its
// timeline, the change feed, the log, the PDF, the CSV file, the signatures
// and the comments about a field. The functions are pure and deterministic
// (I6).

import { authorize } from './authorize.js'
import { type FlowStep, fieldsOf } from './definition.js'
import type { Instance } from './instance.js'
import { type ActorId, eventsOfInstance } from './operation.js'
import { evaluateRules } from './rules.js'
import { standingOf } from './standing.js'
import { mayRead, type StatusContext } from './status.js'

/**
 * The events by which a person had a step as its holder or decider. They are
 * literals, because the modules that define them import this one (an ESM cycle).
 */
export const ACTED: ReadonlySet<string> = new Set([
  'step.claimed@1',
  'step.completed@1',
  'step.decided@1',
])

/** Whether a person reads the submissions of the whole flow, with every step of them (AC-1, I8). */
export function readsWholeFlow(context: StatusContext): boolean {
  return authorize(context.grants, 'instance.read', `flow:${context.flow}`)
}

/**
 * The steps of an instance that a person has (ADR 0021), in definition order:
 * the request form for the starter, the steps that they were an assignee, a
 * holder or a decider of, the open step where they stand in for one, and all of
 * them for a holder of `instance.read`. It is empty for a person who may not
 * read the instance.
 */
export function visibleSteps(
  actor: ActorId,
  instance: Instance,
  context: StatusContext
): readonly FlowStep[] {
  const { steps } = context.definition
  if (!mayRead(actor, instance, context)) return []
  // A draft is its starter's alone (VT-4), so nobody else gets here with one.
  if (readsWholeFlow(context)) return steps
  const own = new Set<unknown>()
  for (const { step, members } of instance.assignees) if (members.includes(actor)) own.add(step)
  if (standingOf(instance, actor) !== undefined) own.add(instance.currentStep)
  for (const { standIn, step } of instance.stoodIn ?? []) if (standIn === actor) own.add(step)
  if (instance.instanceId !== undefined) {
    for (const event of eventsOfInstance(context.log, instance.instanceId)) {
      if (event.actor === actor && ACTED.has(event.type)) own.add(event.payload.step)
    }
  }
  return steps.filter(
    (step, index) => own.has(step.key) || (index === 0 && actor === instance.starter)
  )
}

/**
 * The keys of the fields that a person sees on some steps, after the rules of
 * each step (FM-2, FM-3). A step whose rule gives no answer shows nothing.
 */
export function fieldsOnSteps(
  actor: ActorId,
  instance: Pick<Instance, 'values' | 'currentStep' | 'standing'>,
  steps: readonly FlowStep[]
): ReadonlySet<string> {
  const shown = new Set<string>()
  // A stand-in sees the step as the person does (AS-8).
  const person = instance.standing?.find((one) => one.standIn === actor)?.person
  for (const step of steps) {
    let state: ReturnType<typeof evaluateRules>
    try {
      const as = step.key === instance.currentStep ? (person ?? actor) : actor
      state = evaluateRules(step, instance.values ?? {}, as)
    } catch {
      continue
    }
    for (const { key } of fieldsOf(step)) {
      const field = state.fields[key]
      if (field?.visible && !field.skipped) shown.add(key)
    }
  }
  return shown
}

/**
 * Whether a person may read one field of an instance (VT-4, FM-3, I8): one of
 * their steps shows it. A holder of `instance.read` reads every field. The
 * answer is for many keys of one instance, so it evaluates the rules once, and
 * only when somebody asks.
 */
export function fieldReader(
  actor: ActorId,
  instance: Instance,
  context: StatusContext
): (key: string) => boolean {
  if (!mayRead(actor, instance, context)) return () => false
  if (readsWholeFlow(context)) return () => true
  let shown: ReadonlySet<string> | undefined
  return (key) => {
    shown ??= fieldsOnSteps(actor, instance, visibleSteps(actor, instance, context))
    return shown.has(key)
  }
}
