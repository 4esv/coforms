// WF-1, WF-2, AS-1, AS-3, AS-7, SE-3, SE-4: what the workflow says about one
// step in words: who acts, how many must decide, when it is due, and where
// each outcome leads. Pure: the names come from the caller (I6), and nothing
// here decides what the engine will do (A9).

import { outcomeLabel, stepName } from '../../../../app/builder/edits.js'
import {
  type BuilderModel,
  type BuilderPart,
  type BuilderStep,
  positiveMinutes,
  splitList,
  type Transition,
  targetsOfStep,
  treeOf,
} from '../../../../app/builder/model.js'
import { nameOfPart } from '../../../../app/builder/parts.js'
import { list } from '../../../lib/conditions.js'
import {
  conditionWords,
  count,
  type fieldWords,
  humanize,
  outcomeVerb,
} from '../../../lib/words.js'

export type TargetWords = (target: string) => string
export type LabelledFields = ReturnType<typeof fieldWords>

/** The outcome with which the person who decides names the earlier step (WF-3). */
export const SEND_BACK = 'send_back'

export type TimeUnit = 'minutes' | 'hours' | 'days'
const UNITS: Readonly<Record<TimeUnit, number>> = { minutes: 1, hours: 60, days: 1440 }

/** The largest unit that says a length of time without a fraction. */
export function unitOf(minutes: number | undefined): TimeUnit {
  if (minutes === undefined || minutes % UNITS.days === 0) return 'days'
  return minutes % UNITS.hours === 0 ? 'hours' : 'minutes'
}
export const inUnit = (minutes: number, unit: TimeUnit): number => minutes / UNITS[unit]
export const minutesFrom = (value: number, unit: TimeUnit): number =>
  Math.max(1, Math.round(value * UNITS[unit]))

/** "5 days", "4 hours", "90 minutes". */
export function lengthOf(minutes: number): string {
  const unit = unitOf(minutes)
  return count(inUnit(minutes, unit), unit.slice(0, -1))
}

/** "day", "3 days": what stands after "every". */
export function everyOf(minutes: number): string {
  const words = lengthOf(minutes)
  return words.startsWith('1 ') ? words.slice(2) : words
}

/** A name inside a sentence: the reader is "you" there. */
export const inside = (name: string): string => (name === 'You' ? 'you' : name)

/** What people read for an outcome of a step (ADR 0032). */
export const labelOfOutcome = (step: BuilderStep | undefined, outcome: string): string =>
  (step === undefined ? undefined : outcomeLabel(step, outcome)) ?? outcomeVerb(outcome)

/** Everybody who acts on a step, through its parts too (WF-6). */
export const targetsOf = (step: BuilderStep): readonly string[] => targetsOfStep(step)

/** Who acts on a step. The first step belongs to whoever makes the request. */
export function whoWords(step: BuilderStep, index: number, words: TargetWords): string {
  if (index === 0) return 'Filled in by the requester'
  if (step.parts.length > 0) return list(step.parts.map(nameOfPart))
  const targets = targetsOf(step)
  return targets.length === 0 ? 'No assignee' : list(targets.map(words), 'or')
}

/** Whether a target can stand for more than one person. */
export const isMany = (target: string): boolean => /^(group|team):/.test(target)

/** How many must decide before the step is over (AS-7). */
export function decisionWords(step: BuilderStep): string {
  if (step.parts.length > 0) return `All ${step.parts.length} parts must approve`
  if (step.completion === 'all') return 'Everyone must approve'
  const needed = positiveMinutes(step.completion)
  if (needed !== undefined)
    return needed === 1 ? 'One approval is needed' : `${needed} approvals are needed`
  const targets = targetsOf(step)
  return targets.length > 1 || targets.some(isMany)
    ? 'The first person to claim it decides'
    : 'One person decides'
}

/** One part of a step in words (WF-6): who decides, how many, and when it is not needed. */
export interface PartFacts {
  readonly key: string
  readonly name: string
  readonly who: string
  readonly rule: string
  readonly time: string | undefined
  readonly skip: string | undefined
  /** It has nobody, so no request can pass the step. */
  readonly empty: boolean
}

export const partFacts = (
  step: BuilderStep,
  words: TargetWords,
  fields: LabelledFields
): readonly PartFacts[] =>
  step.parts.map((part) => {
    const targets = part.targets.filter((target) => target.trim() !== '')
    return {
      key: part.key,
      name: nameOfPart(part),
      who: targets.length === 0 ? 'No assignee' : list(targets.map(words), 'or'),
      rule: partRule(part),
      time: timeWords(part),
      skip: skipWords(part, fields),
      empty: targets.length === 0,
    }
  })

/** How many people of a part must approve. Nobody claims a part, so any of them can. */
export function partRule(part: Pick<BuilderPart, 'completion' | 'targets'>): string {
  if (part.completion === 'all') return 'Everyone approves'
  const needed = positiveMinutes(part.completion) ?? 1
  if (needed > 1) return `${needed} approvals`
  return part.targets.length > 1 || part.targets.some(isMany) ? 'One of them approves' : ''
}

/** When a step is due and what happens until then; undefined without a time. */
export function timeWords(
  step: Pick<BuilderStep, 'deadlineMinutes' | 'reminderMinutes'>
): string | undefined {
  const due = positiveMinutes(step.deadlineMinutes)
  const every = positiveMinutes(step.reminderMinutes)
  const parts = [
    ...(due === undefined ? [] : [`Due in ${lengthOf(due)}`]),
    ...(every === undefined
      ? []
      : [`${due === undefined ? 'R' : 'r'}eminder every ${everyOf(every)}`]),
  ]
  return parts.length === 0 ? undefined : parts.join(', ')
}

/** Who is added when a step is late (SE-4). */
export function escalationWords(step: BuilderStep, words: TargetWords): string | undefined {
  const targets = splitList(step.escalationTargets)
  if (targets.length === 0) return undefined
  return `When late, adds ${list(targets.map((target) => inside(words(target))))}`
}

/** Where one outcome leads (WF-2, ADR 0018). */
export type Way =
  | { readonly kind: 'next'; readonly to: string | undefined }
  | { readonly kind: 'forward'; readonly to: string }
  | { readonly kind: 'back'; readonly to: string }
  /** The person who decides names the earlier step. */
  | { readonly kind: 'any-earlier' }
  | { readonly kind: 'end'; readonly result: string }
  /** It names a step that the form does not have. */
  | { readonly kind: 'lost'; readonly to: string }

export interface OutcomeFacts {
  readonly outcome: string
  readonly label: string
  readonly way: Way
  /** Whether the person must write why. A return always asks. */
  readonly comment: boolean
}

export function wayOf(model: BuilderModel, index: number, outcome: string): Way {
  const step = model.steps[index]
  if (outcome === SEND_BACK) return { kind: 'any-earlier' }
  const next = model.steps[index + 1]?.key
  const way: Transition | undefined = step?.transitions[outcome]
  if (way?.end !== undefined) return { kind: 'end', result: way.end }
  // A step that is named is entered whatever its condition says; the next one can be skipped.
  const sure = model.steps[index + 1]?.skipWhen === undefined
  if (way?.to === undefined || (way.to === next && sure)) return { kind: 'next', to: next }
  const at = model.steps.findIndex((entry) => entry.key === way.to)
  if (at === -1) return { kind: 'lost', to: way.to }
  return { kind: at < index ? 'back' : 'forward', to: way.to }
}

export function outcomesOf(model: BuilderModel, index: number): readonly OutcomeFacts[] {
  const step = model.steps[index]
  if (step === undefined) return []
  return splitList(step.outcomes).map((outcome) => {
    const way = wayOf(model, index, outcome)
    return {
      outcome,
      label: labelOfOutcome(step, outcome),
      way,
      comment:
        way.kind === 'back' ||
        way.kind === 'any-earlier' ||
        step.transitions[outcome]?.comment === 'required',
    }
  })
}

const RESULTS: Readonly<Record<string, string>> = { rejected: 'Rejected', approved: 'Approved' }
/** The result of an end as every list shows it. */
export const resultWords = (result: string): string => RESULTS[result] ?? humanize(result)

/** The destination of an outcome in words: "Finance approval", "Ends as Rejected". */
export function wayWords(model: BuilderModel, way: Way): string {
  switch (way.kind) {
    case 'end':
      return `Ends as ${resultWords(way.result)}`
    case 'any-earlier':
      return 'Back to an earlier step'
    case 'lost':
      return 'A step that is not there'
    case 'next':
      if (way.to === undefined) return 'Completed'
      break
  }
  const step = model.steps.find((entry) => entry.key === way.to)
  const name = step === undefined ? humanize(way.to ?? '') : stepName(step)
  return way.kind === 'back' ? `Back to ${name}` : name
}

/** The condition that passes a step, as a sentence without its first word: "Total is at most 10,000". */
export function skipWords(
  step: Pick<BuilderStep, 'skipWhen'>,
  fields: LabelledFields
): string | undefined {
  const { skipWhen } = step
  if (skipWhen === undefined) return undefined
  // A source without words of its own says at least that it is one.
  if (skipWhen.kind === 'json' && !skipWhen.text.includes('"label"')) {
    return 'its TypeScript condition is true'
  }
  return conditionWords(treeOf(skipWhen), fields)
}

/** The connector operations of a step, which the model keeps as it read them (SE-7). */
export function callsOf(
  step: BuilderStep
): readonly { readonly operation: string; readonly outcomes: readonly string[] }[] {
  const calls = step.raw?.calls
  if (!Array.isArray(calls)) return []
  return calls.flatMap((call: unknown) => {
    const { operation, outcomes } = (call ?? {}) as Record<string, unknown>
    if (typeof operation !== 'string') return []
    return [{ operation, outcomes: Array.isArray(outcomes) ? outcomes.map(String) : [] }]
  })
}

/** An operation of a connection as people read it: "chat.message" is "Chat: message". */
export const callName = (operation: string): string => {
  const [connection = '', ...rest] = operation.split('.')
  const what = humanize(rest.join(' ')).toLowerCase()
  return what === '' ? humanize(connection) : `${humanize(connection)}: ${what}`
}

/** Everything about a step in one sentence, for a screen reader and a tooltip. */
export function describeStep(
  model: BuilderModel,
  index: number,
  words: TargetWords,
  fields: LabelledFields
): string {
  const step = model.steps[index]
  if (step === undefined) return ''
  const skip = skipWords(step, fields)
  const late = escalationWords(step, words)
  const time = timeWords(step)
  return [
    `Step ${index + 1}, ${stepName(step)}`,
    whoWords(step, index, words),
    ...(index === 0 ? [] : [decisionWords(step)]),
    ...partFacts(step, words, fields).map(
      (part) =>
        `${part.name}: ${part.who}${part.skip === undefined ? '' : `, not needed when ${part.skip}`}`
    ),
    ...(time === undefined ? [] : [time]),
    ...(late === undefined ? [] : [late]),
    ...(skip === undefined ? [] : [`Skipped when ${skip}`]),
    ...(index === 0
      ? []
      : outcomesOf(model, index).map((entry) => `${entry.label}: ${wayWords(model, entry.way)}`)),
  ].join('. ')
}
