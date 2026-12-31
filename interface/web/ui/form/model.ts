// The form of a step while somebody fills it in: which fields its rules show,
// require, lock and fold away, what still needs an answer, and what is wrong
// with a value, in words. It is presentation only. The engine runs the same
// rules again on every write and its answer stands (FM-2, FM-3, FM-4, A9), so
// a condition that this file cannot read changes nothing here.

import {
  type Control,
  type FormField,
  type FormView,
  formModel,
  type JsonValue,
  withOptions,
} from '../../../app/form.js'
import { humanize, routeOf } from '../../../app/format.js'
import { skipSentence } from '../../lib/conditions.js'
import { fieldWords } from '../../lib/words.js'
import { filledRows, rowsOf } from './rows.js'

export type { Control, FormField, JsonValue }
export type Values = Readonly<Record<string, JsonValue | undefined>>

type Json = Readonly<Record<string, unknown>>
const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const records = (value: unknown): readonly Json[] =>
  Array.isArray(value) ? value.filter(isRecord) : []
const strings = (value: unknown): readonly string[] | undefined =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : undefined

export interface SectionState {
  readonly key: string
  /** Empty for the fields of a form without sections. */
  readonly title: string
  readonly collapsed: boolean
  readonly fields: readonly FormField[]
  /** How many of its questions there are, and how many have an answer. */
  readonly count: number
  readonly answered: number
  /** The required fields without an answer. */
  readonly missing: readonly string[]
}

export interface FormState {
  readonly stepKey: string
  readonly sections: readonly SectionState[]
  /** Every field that shows, in order. */
  readonly fields: readonly FormField[]
  readonly required: readonly string[]
  readonly missing: readonly string[]
}

/** The value of a condition, or undefined for one that only the engine can read. */
export function evaluate(expression: unknown, data: Json): unknown {
  if (!isRecord(expression)) return expression
  const [[operator, raw] = ['', undefined], ...more] = Object.entries(expression)
  if (more.length > 0) return undefined
  if (operator === 'var') {
    let current: unknown = data
    for (const part of String(raw).split('.')) current = isRecord(current) ? current[part] : null
    return current ?? null
  }
  const parts = Array.isArray(raw) ? raw : [raw]
  if (operator === 'in') {
    const [needle, stack] = [
      evaluate(parts[0], data),
      Array.isArray(parts[1]) ? parts[1] : evaluate(parts[1], data),
    ]
    if (needle === undefined || stack === undefined) return undefined
    if (Array.isArray(stack)) return stack.includes(needle)
    return typeof stack === 'string' && typeof needle === 'string' ? stack.includes(needle) : false
  }
  const values = parts.map((part) => evaluate(part, data))
  const truthy = (value: unknown): boolean =>
    Array.isArray(value) ? value.length > 0 : Boolean(value)
  if (operator === 'and') {
    if (values.some((value) => value !== undefined && !truthy(value))) return false
    return values.includes(undefined) ? undefined : true
  }
  if (operator === 'or') {
    if (values.some((value) => value !== undefined && truthy(value))) return true
    return values.includes(undefined) ? undefined : false
  }
  if (values.includes(undefined)) return undefined
  const [a, b, c] = values as readonly (string | number | null)[]
  switch (operator) {
    case '!':
    case 'not':
      return !truthy(a)
    case '!!':
      return truthy(a)
    case 'if':
      return truthy(a) ? b : c
    case '==':
      // biome-ignore lint/suspicious/noDoubleEquals: JSON Logic `==` is a loose comparison (FM-5).
      return a == b
    case '!=':
      // biome-ignore lint/suspicious/noDoubleEquals: JSON Logic `!=` is a loose comparison (FM-5).
      return a != b
    case '===':
      return a === b
    case '!==':
      return a !== b
    case '<':
      return Number(a) < Number(b)
    case '<=':
      return Number(a) <= Number(b)
    case '>':
      return Number(a) > Number(b)
    case '>=':
      return Number(a) >= Number(b)
    case '+':
      return Number(a) + Number(b)
    case '-':
      return Number(a) - Number(b)
    case '*':
      return Number(a) * Number(b)
    case '/':
      return Number(a) / Number(b)
    case '%':
      return Number(a) % Number(b)
    default:
      return undefined
  }
}

/** Whether a value is an answer. A checkbox that is not ticked is one; an empty row is not. */
export function answered(value: JsonValue | undefined, control?: Control): boolean {
  if (value === undefined || value === null || value === '') return false
  if (typeof value === 'string') return value.trim() !== ''
  if (Array.isArray(value)) {
    return control === 'repeating' ? filledRows(rowsOf(value)).length > 0 : value.length > 0
  }
  return control === 'checkbox' ? value === true : true
}

export interface StateOptions {
  /** The reader, for a rule about the person. */
  readonly me?: string
  /** The option lists that other systems supplied (FM-6). */
  readonly options?: unknown
  /** The lists of the read of a request. They win over what the definition says. */
  readonly view?: FormView & { readonly collapsed?: readonly string[] }
}

const stepsOf = (definition: Json): readonly Json[] => records(definition.steps)

/** The answers that a form holds before anybody types: its own and those of a connector (FM-6). */
export function defaultsOf(definition: Json, stepKey: string, supplied?: unknown): Values {
  const step = stepsOf(definition).find((entry) => entry.key === stepKey)
  const groups = step === undefined ? [] : [step, ...records(step.sections)]
  const own = groups
    .flatMap((group) => records(group.fields))
    .filter((field) => field.default !== undefined)
    .map((field) => [String(field.key), field.default as JsonValue] as const)
  return { ...Object.fromEntries(own), ...(isRecord(supplied) ? (supplied as Values) : {}) }
}

const BY_ANSWER = 'Required because of your other answers.'

/** The form of a step with these answers. */
export function formState(
  definition: Json | undefined,
  stepKey: string,
  values: Values,
  options: StateOptions = {}
): FormState {
  const { view } = options
  const steps = definition === undefined ? [] : stepsOf(definition)
  const step = steps.find((entry) => entry.key === stepKey)
  const sections = records(step?.sections)
  const keys = [step ?? {}, ...sections].flatMap((group) =>
    records(group.fields).map((field) => String(field.key))
  )
  const visible = new Set(strings(step?.visible) ?? keys)
  // The request form is the starter's own, so a form without a list is open (ADR 0014).
  const editable = new Set(strings(step?.editable) ?? (step === steps[0] ? keys : []))
  const required = new Set(
    [step ?? {}, ...sections].flatMap((group) =>
      records(group.fields)
        .filter((field) => field.required === true)
        .map((field) => String(field.key))
    )
  )
  // A field that stood there and is required now says so. One that an answer brought says it by coming.
  const comes = new Set(
    records(step?.rules)
      .filter((rule) => ['show', 'hide', 'skip'].includes(String(rule.effect)))
      .flatMap((rule) => strings(rule.targets) ?? [])
  )
  const asked = new Set<string>()
  const skipped = new Set<string>()
  const hiddenSections = new Set<string>()
  const collapsed = new Set(
    sections.filter((section) => section.collapsed === true).map((section) => String(section.key))
  )
  const data: Json = { ...values, context: { step: stepKey, user: options.me ?? null } }
  for (const rule of records(step?.rules)) {
    if (evaluate(rule.when, data) !== true) continue
    for (const target of strings(rule.targets) ?? []) {
      if (target.startsWith('section:')) {
        const section = target.slice('section:'.length)
        if (rule.effect === 'show') hiddenSections.delete(section)
        else if (rule.effect === 'hide' || rule.effect === 'skip') hiddenSections.add(section)
        else if (rule.effect === 'collapse') collapsed.add(section)
      } else if (rule.effect === 'show') visible.add(target)
      else if (rule.effect === 'hide') visible.delete(target)
      else if (rule.effect === 'require') {
        if (!required.has(target) && !comes.has(target)) asked.add(target)
        required.add(target)
      } else if (rule.effect === 'lock') editable.delete(target)
      else if (rule.effect === 'skip') skipped.add(target)
    }
  }
  const plain = Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined)
  ) as Readonly<Record<string, JsonValue>>
  const priced = pricedIn(steps)
  const model = withOptions(
    formModel(definition, stepKey, plain, {
      visible: keys.filter((key) => visible.has(key) && !skipped.has(key)),
      editable: [...editable],
      required: [...required],
      ...view,
    }),
    options.options
  )
  const byRead = view?.fields !== undefined || view?.visible !== undefined
  const grouped = sections.length > 0 && model.sections.length > 0
  const shown = grouped
    ? model.sections.filter((section) => byRead || !hiddenSections.has(section.key))
    : [{ key: '', fields: model.fields }]
  const folded = view?.collapsed === undefined ? collapsed : new Set(view.collapsed)
  const labels = new Map(
    sections.flatMap((section) =>
      typeof section.label === 'string' ? [[String(section.key), section.label] as const] : []
    )
  )
  const states = shown
    .filter((section) => section.fields.length > 0)
    .map((section): SectionState => {
      const asks = section.fields.filter((field) => field.control !== 'static')
      const isAnswered = (field: FormField): boolean =>
        answered(values[field.key] ?? field.value, field.control)
      return {
        key: section.key,
        title: section.key === '' ? '' : (labels.get(section.key) ?? humanize(section.key)),
        collapsed: folded.has(section.key),
        fields: section.fields
          .map(priced)
          .map((field) =>
            asked.has(field.key) && field.editable
              ? { ...field, help: [field.help, BY_ANSWER].filter(Boolean).join(' ') }
              : field
          ),
        count: asks.length,
        answered: asks.filter(isAnswered).length,
        missing: asks
          .filter((field) => field.required && field.editable && !isRequiredMet(field, values))
          .map((field) => field.key),
      }
    })
  const fields = states.flatMap((section) => section.fields)
  return {
    stepKey,
    sections: states,
    fields,
    required: fields.filter((field) => field.required).map((field) => field.key),
    missing: states.flatMap((section) => section.missing),
  }
}

/** The rows of a table name no currency, so their amounts are in the one that the form uses. */
function pricedIn(steps: readonly Json[]): (field: FormField) => FormField {
  const used = new Set(
    steps
      .flatMap((step) => [step, ...records(step.sections)])
      .flatMap((group) => records(group.fields))
      .map((field) => field.currency)
      .filter((currency) => typeof currency === 'string')
  )
  const [only] = used
  return (field) =>
    used.size === 1 && only !== undefined && field.control === 'repeating'
      ? { ...field, currency: field.currency ?? only }
      : field
}

const isRequiredMet = (field: FormField, values: Values): boolean =>
  answered(values[field.key] ?? field.value, field.control)

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE = /^\+?[0-9][0-9 ()-]*$/

/** What is wrong with the form of an answer, as the engine would find it (FM-4). Nothing for no answer. */
export function checkField(field: FormField, value: JsonValue | undefined): string | undefined {
  if (!answered(value, field.control)) return undefined
  switch (field.control) {
    case 'email':
      return EMAIL.test(String(value).trim())
        ? undefined
        : 'Enter an email address, such as name@example.edu.'
    case 'phone':
      return PHONE.test(String(value).trim())
        ? undefined
        : 'Enter a phone number with digits, spaces and hyphens only.'
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(String(value))
        ? undefined
        : 'Enter a date, such as 24 Dec 2026.'
    case 'select':
    case 'radio':
      return field.options.includes(String(value))
        ? undefined
        : `“${String(value)}” is not one of the options any more. Choose another.`
    case 'multi-select':
      return Array.isArray(value) && value.every((entry) => field.options.includes(String(entry)))
        ? undefined
        : 'One of the choices is not an option any more. Choose again.'
    default:
      return undefined
  }
}

const CHOICES: ReadonlySet<Control> = new Set(['select', 'multi-select', 'radio', 'yes-no'])

/** What a required field without an answer asks for. */
export function missingWords(field: FormField): string {
  if (CHOICES.has(field.control)) return 'Choose an option.'
  const words: Partial<Record<Control, string>> = {
    date: 'Enter a date.',
    money: 'Enter an amount.',
    number: 'Enter a number.',
    user: 'Choose a person.',
    file: 'Choose a file.',
    checkbox: 'Confirm this to go on.',
    signature: 'Sign here.',
    repeating: 'Fill in at least one row.',
    email: 'Enter an email address.',
    phone: 'Enter a phone number.',
  }
  return words[field.control] ?? 'Enter an answer.'
}

/** Everything that a review would send back: a wrong form and a required answer that is missing. */
export function checkForm(state: FormState, values: Values): Readonly<Record<string, string>> {
  const found: Record<string, string> = {}
  for (const field of state.fields) {
    if (!field.editable || field.control === 'static') continue
    const problem =
      checkField(field, values[field.key]) ??
      (state.missing.includes(field.key) ? missingWords(field) : undefined)
    if (problem !== undefined) found[field.key] = problem
  }
  return found
}

/** One step ahead of a request, for the list of what happens next. */
export interface AheadStep {
  readonly key: string
  readonly title: string
  readonly who: string
  /** The words of its condition, when only the answers can say whether it happens. */
  readonly condition?: string
}

/**
 * The steps after the request form with who decides. A step that its condition
 * leaves out with the present answers is not there; one whose answer is still
 * missing says when it happens.
 */
export function routeAhead(
  definition: Json,
  values: Values,
  names: Readonly<Record<string, string>> = {}
): readonly AheadStep[] {
  const words = fieldWords(definition)
  const steps = stepsOf(definition)
  return routeOf(definition, names)
    .slice(1)
    .flatMap((entry): readonly AheadStep[] => {
      const step = steps.find((candidate) => candidate.key === entry.key)
      const title = typeof step?.label === 'string' ? step.label : entry.name
      // With parts, the ones that the present answers leave out are not asked (WF-6).
      const parts = records(step?.parts)
      const asked = entry.targets.filter(
        (_, at) =>
          parts[at]?.skipWhen === undefined || evaluate(parts[at].skipWhen, values) !== true
      )
      const base = { key: entry.key, title, who: asked.join(', ') }
      if (step?.skipWhen === undefined) return [base]
      const open = variablesOf(step.skipWhen).some((key) => !answered(values[key]))
      const skip = open ? undefined : evaluate(step.skipWhen, values)
      if (skip === true) return []
      if (skip === false) return [base]
      return [{ ...base, condition: skipSentence(step.skipWhen, words) }]
    })
}

/** The fields that a condition reads. */
export function variablesOf(expression: unknown): readonly string[] {
  if (Array.isArray(expression)) return expression.flatMap(variablesOf)
  if (!isRecord(expression)) return []
  if (typeof expression.var === 'string') return [expression.var.split('.')[0] ?? '']
  return Object.values(expression).flatMap(variablesOf)
}

/**
 * The fields of the request form that a rule or a route reads, so that a submit
 * can say "no answer" for them. The rules of a later step count: it refuses a
 * decision when they read an answer that nobody gave. A route reads fields of
 * later steps too, and the engine takes no word about those from this step (FM-3).
 */
export function readByRules(definition: Json, stepKey: string): readonly string[] {
  const step = stepsOf(definition).find((entry) => entry.key === stepKey)
  const own = new Set(
    [step ?? {}, ...records(step?.sections)].flatMap((group) =>
      records(group.fields).map((field) => String(field.key))
    )
  )
  const found = stepsOf(definition).flatMap((entry) => [
    ...records(entry.rules).flatMap((rule) => variablesOf(rule.when)),
    ...variablesOf(entry.skipWhen),
    ...records(entry.parts).flatMap((part) => variablesOf(part.skipWhen)),
  ])
  return [...new Set(found)].filter((key) => own.has(key))
}

/**
 * The answers that a decision carries. One that a rule reads goes along also
 * when nobody gave it, as "no answer": without it the engine refuses the rule (FM-2).
 */
export function carriedAnswers(
  fields: readonly { readonly key: string; readonly control: string }[],
  values: Readonly<Record<string, JsonValue | undefined>>,
  typed: Readonly<Record<string, JsonValue | undefined>>,
  ruled: readonly string[]
): Readonly<Record<string, JsonValue>> {
  return Object.fromEntries(
    fields.flatMap(({ key, control }) => {
      if (control === 'static') return []
      // A signature that the engine holds is no value of the form (FM-8).
      if (control === 'signature' && !Object.hasOwn(typed, key)) return []
      const value = values[key] ?? (ruled.includes(key) ? null : values[key])
      return value === undefined ? [] : [[key, value]]
    })
  )
}
