// Issue #317, S20, WF-6, AS-7, FM-3, SE-3, SE-4, ADR 0037, I6: the parts of a step.
//
// A step can ask several parts for a decision at the same time: legal, finance
// and IT read one request side by side. The outcomes, their labels and where
// they lead belong to the step. A part says who decides, how many of them, when
// it does not apply and which fields its people see. This module holds the
// setting and its rules at push. group.ts holds the round. Every function is
// pure (I6).

import {
  type Field,
  type FlowStep,
  fieldsOf,
  type JsonValue,
  type StepCompletion,
  type Target,
} from './definition.js'
import { MAX_LABEL, readWords } from './labels.js'

/** One part of a step (WF-6). What a part does not set, it takes from the step. */
export type StepPart = {
  readonly key: string
  /** What a person reads for the part, for example "Finance" (ADR 0032). Absent means the key in words. */
  readonly label?: string
  readonly targets: readonly Target[]
  /** How many people of the part must approve (AS-7). Absent or `first` means one, with no claim. */
  readonly completion?: StepCompletion
  /** The part does not apply when it is true, read when the instance enters the step. */
  readonly skipWhen?: JsonValue
  /** The field keys that the people of the part see (FM-3); absent means what the step shows. */
  readonly fields?: readonly string[]
  readonly reminderMinutes?: number
  readonly deadlineMinutes?: number
  readonly escalationTargets?: readonly Target[]
}

/** One part that does not apply to an instance, and the condition that says so (S20). */
export type SkippedPart = { readonly part: string; readonly condition: JsonValue }

/** The settings of a part. Anything else is refused, because the step holds it or no part has it. */
const SETTINGS: ReadonlySet<string> = new Set([
  'key',
  'label',
  'targets',
  'completion',
  'skipWhen',
  'fields',
  'reminderMinutes',
  'deadlineMinutes',
  'escalationTargets',
])

/** What the reader of a step gives the reader of its parts. */
export type PartReaders = {
  readonly step: string
  readonly targets: (body: unknown) => readonly Target[]
  readonly completion: (body: unknown, of: string) => StepCompletion | undefined
  readonly fieldKeys: ReadonlySet<string>
  /** The keys that `visible` of the step lists; absent when it shows all of them. */
  readonly visible?: readonly string[]
}

/** Read the optional `parts` of a step (WF-6). A step without the key has none. */
export function readParts(body: unknown, read: PartReaders): readonly StepPart[] | undefined {
  if (body === undefined) return undefined
  const { step } = read
  if (!Array.isArray(body) || body.length < 2) {
    throw new Error(`flow definition: the parts of step ${step} must be two or more (WF-6)`)
  }
  const parts = body.map((entry) => readPart(entry, read))
  const twice = parts.find(({ key }, index) => parts.findIndex((one) => one.key === key) !== index)
  if (twice !== undefined) {
    throw new Error(`flow definition: step ${step} has two parts with the key ${twice.key} (WF-6)`)
  }
  return parts
}

function readPart(body: unknown, read: PartReaders): StepPart {
  const { step } = read
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new Error(`flow definition: a part of step ${step} is not an object (WF-6)`)
  }
  const given = body as Readonly<Record<string, unknown>>
  if (typeof given.key !== 'string' || given.key === '') {
    throw new Error(`flow definition: a part of step ${step} has no key (WF-6)`)
  }
  const what = `the part ${given.key} of step ${step}`
  const fail = (why: string): never => {
    throw new Error(`flow definition: ${what} ${why} (WF-6)`)
  }
  const unknown = Object.keys(given).find((name) => !SETTINGS.has(name))
  if (unknown !== undefined) fail(`cannot set ${unknown}`)
  const targets = read.targets(given.targets)
  if (targets.length === 0) fail('goes to nobody; name a target')
  const label = readWords(given.label, `the label of ${what}`, MAX_LABEL)
  const completion = read.completion(given.completion, what)
  const fields = readPartFields(given.fields, read, fail)
  const minutes = (name: 'reminderMinutes' | 'deadlineMinutes'): number | undefined => {
    const value = given[name]
    if (value === undefined) return undefined
    if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value
    return fail(`has a ${name} that is not a positive integer`)
  }
  const reminderMinutes = minutes('reminderMinutes')
  const deadlineMinutes = minutes('deadlineMinutes')
  const escalationTargets =
    given.escalationTargets === undefined ? undefined : read.targets(given.escalationTargets)
  return {
    key: given.key,
    ...(label === undefined ? {} : { label }),
    targets,
    ...(completion === undefined ? {} : { completion }),
    ...(given.skipWhen === undefined ? {} : { skipWhen: given.skipWhen as JsonValue }),
    ...(fields === undefined ? {} : { fields }),
    ...(reminderMinutes === undefined ? {} : { reminderMinutes }),
    ...(deadlineMinutes === undefined ? {} : { deadlineMinutes }),
    ...(escalationTargets === undefined ? {} : { escalationTargets }),
  }
}

function readPartFields(
  body: unknown,
  { fieldKeys, visible }: PartReaders,
  fail: (why: string) => never
): readonly string[] | undefined {
  if (body === undefined) return undefined
  if (!Array.isArray(body) || body.some((key) => typeof key !== 'string')) {
    return fail('has fields that are not a list of field keys')
  }
  const missing = (body as string[]).find(
    (key) => !fieldKeys.has(key) || visible?.includes(key) === false
  )
  if (missing !== undefined) fail(`names a field that the step does not show: ${missing}`)
  return body as string[]
}

/** Refuse what a step with parts cannot set itself, because each part does (WF-6). */
export function checkPartsOf(step: FlowStep, body: Readonly<Record<string, unknown>>): void {
  if (step.parts === undefined) return
  const fail = (why: string): never => {
    throw new Error(`flow definition: step ${step.key} has parts, so it cannot ${why} (WF-6)`)
  }
  if (step.targets.length > 0) fail('have targets of its own')
  for (const name of ['completion', 'takeover', 'idleMinutes']) {
    if (body[name] !== undefined) fail(`set ${name}`)
  }
  if ((step.editable ?? []).length > 0) fail('have editable fields')
}

/** The parts of a step; none for a step that asks one group of people. */
export function partsOf(step: FlowStep | undefined): readonly StepPart[] {
  return step?.parts ?? []
}

/** Every target that a step names, through its parts too (AS-1). */
export function targetsOf(step: FlowStep): readonly Target[] {
  return step.parts === undefined ? step.targets : step.parts.flatMap((part) => part.targets)
}

/** Every target that an escalation of a step can add (SE-4). */
export function escalationTargetsOf(step: FlowStep): readonly Target[] {
  return [
    ...(step.escalationTargets ?? []),
    ...partsOf(step).flatMap((part) => part.escalationTargets ?? []),
  ]
}

/** The timer settings of a part (SE-3, SE-4): its own, and the step's where it sets none. */
export function partTimers(
  step: FlowStep,
  part: StepPart
): Pick<FlowStep, 'reminderMinutes' | 'deadlineMinutes' | 'escalationTargets'> {
  return {
    reminderMinutes: part.reminderMinutes ?? step.reminderMinutes,
    deadlineMinutes: part.deadlineMinutes ?? step.deadlineMinutes,
    escalationTargets: part.escalationTargets ?? step.escalationTargets,
  }
}

/**
 * The step as the people of these parts see it (FM-3, ADR 0021): only their
 * fields, with the rules of the step. A part that lists no fields sees all.
 */
export function stepForParts(step: FlowStep, keys: ReadonlySet<string>): FlowStep {
  const mine = partsOf(step).filter((part) => keys.has(part.key))
  if (mine.some((part) => part.fields === undefined)) return step
  const shown = new Set(mine.flatMap((part) => part.fields ?? []))
  if (fieldsOf(step).every((field) => shown.has(field.key))) return step
  const keep = (fields: readonly Field[]) => fields.filter((field) => shown.has(field.key))
  if (step.sections === undefined) return { ...step, fields: keep(step.fields ?? []) }
  return {
    ...step,
    sections: step.sections
      .map((section) => ({ ...section, fields: keep(section.fields) }))
      .filter((section) => section.fields.length > 0),
  }
}

/** What a valid flow with parts may not mean (S20): a step that leaves itself out. */
export function partWarnings(steps: readonly FlowStep[]): readonly string[] {
  return steps.flatMap((step) =>
    step.parts?.every((part) => part.skipWhen !== undefined)
      ? [
          `step ${step.key}: every part has a condition that leaves it out, so a request that meets them all goes on with no decision here; leave one part without skipWhen if somebody must always decide (WF-6)`,
        ]
      : []
  )
}

/** The parts of a step that a message or an event names (WF-6), whichever way it does. */
export function partsIn(payload: Readonly<Record<string, unknown>>): readonly string[] | undefined {
  const { part, parts } = payload
  if (typeof part === 'string') return [part]
  if (!Array.isArray(parts)) return undefined
  const named = parts.filter((one): one is string => typeof one === 'string')
  return named.length === 0 ? undefined : named
}
