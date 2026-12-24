// SE-7, FM-6, ADR 0023: what a step sends, as the builder edits it. A flow
// holds each value as a JSON Logic expression; a person picks a fact, an
// answer, or writes a text with {{names}} in it. An expression of another
// shape stays as it is. Pure functions (I6).

import { isRecord } from './merge.js'
import type { BuilderField, BuilderModel, BuilderStep } from './model.js'

/** One call of a step, as the definition holds it. */
export type Call = {
  readonly operation: string
  readonly params?: Readonly<Record<string, unknown>>
  readonly outcomes?: readonly string[]
}

/** What every submission knows about itself, by its name in `context`. */
export const FACTS: readonly (readonly [name: string, label: string])[] = [
  ['number', 'Number of the submission'],
  ['form', 'Which form'],
  ['step', 'Which step'],
  ['outcome', 'What was answered'],
  ['link', 'Link to the submission'],
  ['submission', 'Its id'],
  ['user', 'Who did it, as an id'],
]
const FACT_NAMES = new Set(FACTS.map(([name]) => name))

/** Where a value comes from. */
export type Source =
  | { readonly kind: 'none' }
  /** One fact (`context.number`) or one answer (`total`). */
  | { readonly kind: 'value'; readonly path: string }
  | { readonly kind: 'text'; readonly text: string }
  /** An expression that only the text of the definition can say. */
  | { readonly kind: 'other'; readonly json: string }

const varOf = (value: unknown): string | undefined =>
  isRecord(value) && Object.keys(value).length === 1 && typeof value.var === 'string'
    ? value.var
    : undefined

export function sourceOf(expression: unknown, keys: ReadonlySet<string>): Source {
  if (expression === undefined) return { kind: 'none' }
  const path = varOf(expression)
  if (path !== undefined) return { kind: 'value', path }
  if (typeof expression === 'string') return { kind: 'text', text: expression }
  const parts = isRecord(expression) && Object.keys(expression).join() === 'cat' && expression.cat
  if (!Array.isArray(parts)) return { kind: 'other', json: JSON.stringify(expression) }
  const words = parts.map((part) => {
    if (typeof part === 'string') return part
    const read = varOf(part)
    if (read === undefined) return undefined
    // The short name of a fact, unless a field has the same one.
    const fact = /^context\.(\w+)$/.exec(read)?.[1]
    return `{{${fact !== undefined && FACT_NAMES.has(fact) && !keys.has(fact) ? fact : read}}}`
  })
  return words.includes(undefined)
    ? { kind: 'other', json: JSON.stringify(expression) }
    : { kind: 'text', text: words.join('') }
}

/** The expression of a text: the words, with an answer or a fact at each {{name}}. */
export function textExpression(text: string, keys: ReadonlySet<string>): unknown {
  const parts = text.split(/(\{\{\s*[\w.-]+\s*\}\})/).filter((part) => part !== '')
  const read = parts.map((part) => {
    const name = /^\{\{\s*([\w.-]+)\s*\}\}$/.exec(part)?.[1]
    if (name === undefined) return part
    return { var: !keys.has(name) && FACT_NAMES.has(name) ? `context.${name}` : name }
  })
  return read.some((part) => typeof part !== 'string') ? { cat: read } : text
}

export function callsOf(step: BuilderStep): readonly Call[] {
  const held = step.raw?.calls
  return Array.isArray(held)
    ? held.filter((call): call is Call => isRecord(call) && typeof call.operation === 'string')
    : []
}

export function setCalls(step: BuilderStep, calls: readonly Call[]): void {
  const { calls: _before, ...rest } = step.raw ?? {}
  step.raw = calls.length === 0 ? rest : { ...rest, calls }
}

/**
 * What a new call sends. An operation that names its values gets the fact or
 * the answer of the same name, and a text a sentence to start from. One that
 * names none, as a webhook, gets what every receiver asks for.
 */
export function firstParams(
  model: BuilderModel,
  parameters: readonly string[]
): Readonly<Record<string, unknown>> {
  const keys = fieldKeysOf(model)
  if (parameters.length === 0)
    return Object.fromEntries(
      ['number', 'form', 'step', 'outcome', 'link'].map((name) => [
        name,
        { var: `context.${name}` },
      ])
    )
  return Object.fromEntries(
    parameters.flatMap((name) => {
      if (keys.has(name)) return [[name, { var: name }]]
      if (FACT_NAMES.has(name)) return [[name, { var: `context.${name}` }]]
      return name === 'text'
        ? [
            [
              name,
              textExpression('{{form}} No. {{number}}: {{outcome}} at {{step}}\n{{link}}', keys),
            ],
          ]
        : []
    })
  )
}

export function fieldKeysOf(model: BuilderModel): ReadonlySet<string> {
  return new Set(model.steps.flatMap((step) => step.fields.map((field) => field.key)))
}

/** An answer has a new name: the calls and the option of every step follow it (DF-4). */
export function renameInCalls(steps: readonly BuilderStep[], key: string, next: string): void {
  const swap = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(swap)
    if (varOf(value) === key) return { var: next }
    if (!isRecord(value)) return value
    return Object.fromEntries(Object.entries(value).map(([name, held]) => [name, swap(held)]))
  }
  for (const step of steps) {
    const calls = callsOf(step)
    if (calls.length === 0) continue
    setCalls(
      step,
      calls.map((call) =>
        call.params === undefined
          ? call
          : { ...call, params: swap(call.params) as Record<string, unknown> }
      )
    )
  }
}

/**
 * An answer button has a new name, or is gone. A call that only it caused goes
 * with it: without its list the call would follow every answer.
 */
export function outcomeInCalls(step: BuilderStep, outcome: string, next?: string): void {
  const calls = callsOf(step)
  if (calls.length === 0) return
  setCalls(
    step,
    calls.flatMap((call) => {
      if (call.outcomes === undefined || !call.outcomes.includes(outcome)) return [call]
      const outcomes = call.outcomes.flatMap((entry) =>
        entry !== outcome ? [entry] : next === undefined ? [] : [next]
      )
      return outcomes.length === 0 ? [] : [{ ...call, outcomes }]
    })
  )
}

/** Take the options of a choice field from a read, or from the list in the form again. */
export function setOptionsFrom(field: BuilderField, operation: string): void {
  const { optionsFrom: _before, ...rest } = field.raw ?? {}
  field.raw = operation === '' ? rest : { ...rest, optionsFrom: operation }
}
