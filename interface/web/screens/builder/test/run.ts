// DR-1, DR-3, DR-4, S05, WF-2, I7: a test of a form as the page holds it: which
// answers the route reads, an example for each question, and the walk through
// the outcomes that the server answered. The server decides the route; this
// only follows it, step by step, and sends nothing.

import { readsOf } from '../../../../app/builder/edits.js'
import { type BuilderField, type BuilderModel, optionList } from '../../../../app/builder/model.js'
import type { DryRunResult } from '../../../../client/client.js'
import type { JsonValue, Values } from '../../../ui/form/index.js'
import { outcomesOf, SEND_BACK } from '../workflow/facts.js'

/** The answers of the request form that decide which steps a request goes through, in form order. */
export function routeFields(model: BuilderModel): readonly BuilderField[] {
  const read = new Set(
    model.steps.flatMap((step) => [
      ...readsOf(step.skipWhen),
      ...step.parts.flatMap((part) => readsOf(part.skipWhen)),
    ])
  )
  return (model.steps[0]?.fields ?? []).filter((field) => read.has(field.key))
}

const TWO_WEEKS = 14 * 86_400_000

/** An answer that a person could give, so that a test does not start with forty empty fields. */
export function exampleOf(field: BuilderField, now: number, me: string): JsonValue | undefined {
  const options = optionList(field)
  switch (field.control) {
    case 'text':
      return field.label === '' ? 'Example' : `Example ${field.label.toLowerCase()}`
    case 'long-text':
      return 'An example answer, written for a test of this form.'
    case 'email':
      return 'someone@example.org'
    case 'phone':
      return '555 0100'
    case 'number':
      return 10
    case 'money':
      return 1000
    case 'date':
      return new Date(now + TWO_WEEKS).toISOString().slice(0, 10)
    case 'yes-no':
      return 'yes'
    case 'checkbox':
      return true
    case 'select':
    case 'radio':
      return options[0]
    case 'multi-select':
      return options.slice(0, 1)
    case 'user':
      return me
    case 'file':
      return 'example.pdf'
    default:
      return undefined
  }
}

/** Fill what is empty in the request form; what a person typed stays. */
export function withExamples(model: BuilderModel, held: Values, now: number, me: string): Values {
  const next: Record<string, JsonValue | undefined> = { ...held }
  for (const field of model.steps[0]?.fields ?? []) {
    if (next[field.key] !== undefined && next[field.key] !== '') continue
    const example = exampleOf(field, now, me)
    if (example !== undefined) next[field.key] = example
  }
  return next
}

/** What the server gets: the answers that are there. */
export function dataOf(values: Values): Record<string, JsonValue> {
  return Object.fromEntries(
    Object.entries(values).filter(
      (entry): entry is [string, JsonValue] => entry[1] !== undefined && entry[1] !== ''
    )
  )
}

/** One decision that was tried. */
export interface Tried {
  readonly step: string
  readonly outcome: string
  /** The earlier step that a return names. */
  readonly back?: string
}

export interface Walk {
  /** The step that waits now; undefined when the request is over. */
  readonly current: string | undefined
  /** How it ended: `done`, or the result of the outcome that ended it. */
  readonly end: string | undefined
  /** The last decision of each step, from the latest time it was open. */
  readonly decided: ReadonlyMap<string, string>
}

export interface Choice {
  readonly outcome: string
  readonly to: string | undefined
  readonly end: string | undefined
  readonly comment: boolean
  /** The steps that a return can name; empty for every other outcome. */
  readonly earlier: readonly string[]
}

/** What can be chosen at a step of the run, and where it leads with these answers. */
export function choicesAt(
  model: BuilderModel,
  result: DryRunResult,
  step: string
): readonly Choice[] {
  const { active } = result.route
  const index = model.steps.findIndex((entry) => entry.key === step)
  const following = active.find(
    (key) => model.steps.findIndex((entry) => entry.key === key) > index
  )
  return outcomesOf(model, index).map(({ outcome, way, comment }) => {
    // The server's answer first; a step that only a jump reaches is not in it.
    const said = result.outcomes?.find((entry) => entry.step === step && entry.outcome === outcome)
    if (outcome === SEND_BACK) {
      const at = active.indexOf(step)
      const earlier = active.filter((key, place) =>
        at === -1 ? model.steps.findIndex((entry) => entry.key === key) < index : place < at
      )
      return { outcome, to: earlier[0], end: undefined, comment: true, earlier }
    }
    if (said !== undefined) {
      return {
        outcome,
        to: said.to,
        end: said.end,
        comment: said.comment === 'required',
        earlier: [],
      }
    }
    const to =
      way.kind === 'next'
        ? following
        : way.kind === 'end' || way.kind === 'any-earlier'
          ? undefined
          : way.to
    const end = way.kind === 'end' ? way.result : to === undefined ? 'done' : undefined
    return { outcome, to, end, comment, earlier: [] }
  })
}

/** Where the request stands after these decisions. */
export function walkOf(model: BuilderModel, result: DryRunResult, tried: readonly Tried[]): Walk {
  let current: string | undefined = result.next
  let end: string | undefined = result.next === undefined ? 'done' : undefined
  const decided = new Map<string, string>()
  const position = (key: string): number => model.steps.findIndex((entry) => entry.key === key)
  for (const { step, outcome, back } of tried) {
    if (step !== current) break
    const choice: Choice | undefined =
      step === model.steps[0]?.key
        ? { outcome, to: result.next, end: undefined, comment: false, earlier: [] }
        : choicesAt(model, result, step).find((entry) => entry.outcome === outcome)
    if (choice === undefined) break
    decided.set(step, outcome)
    current = back ?? choice.to
    end = current === undefined ? choice.end : undefined
    // A return opens the steps again that come after the one it names.
    if (current !== undefined && position(current) < position(step)) {
      for (const key of [...decided.keys()]) {
        if (position(key) >= position(current)) decided.delete(key)
      }
    }
  }
  return { current, end, decided }
}

/** The steps of a run in the order of the form, the skipped ones in their place. */
export function stepsOfRun(model: BuilderModel, result: DryRunResult): readonly string[] {
  const all = new Set([...result.route.active, ...result.route.skipped.map((entry) => entry.step)])
  return model.steps.map((step) => step.key).filter((key) => all.has(key))
}

/** What the route has that the one before did not, and the other way around. */
export function routeChange(
  before: DryRunResult | undefined,
  now: DryRunResult
): { readonly added: readonly string[]; readonly gone: readonly string[] } | undefined {
  if (before === undefined) return undefined
  const added = now.route.active.filter((step) => !before.route.active.includes(step))
  const gone = before.route.active.filter((step) => !now.route.active.includes(step))
  return added.length + gone.length === 0 ? undefined : { added, gone }
}
