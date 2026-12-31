// VT-7, FM-3, I4, I6, I8, ADR 0026: the number and the subject of a request.
//
// People name a request by a number and by what it is about, not by an id. The
// number counts the starts on the log, so a rebuild gives every request the
// number it had (I4). The subject comes from the answers that the reader may
// see, so two readers can read two subjects and neither learns a hidden answer
// (I8). Every function is pure (I6).

import { type Field, type FlowDefinition, fieldsOf, type JsonValue } from './definition.js'
import { exportedValues, valueCell } from './export.js'
import type { Instance } from './instance.js'
import type { ActorId, Log } from './operation.js'
import type { StatusContext } from './status.js'
import { INSTANCE_STARTED } from './submission.js'
import { answerWords, humanize } from './wording.js'

/** The number before the first one, so that every number has four digits from the start. */
const BASE = 1000

/** The longest subject, and the longest part that one answer gives it. */
const MAX_SUBJECT = 160
const MAX_ANSWER = 80

/** The number of the n-th request that the installation started, counted from 1. */
export function requestNumber(ordinal: number): string {
  return `REQ-${BASE + ordinal}`
}

/** Which request a number names, counted from 1, or undefined when the text is no number. */
export function requestOrdinal(text: string): number | undefined {
  const digits = /^\s*req-(\d{4,10})\s*$/i.exec(text)?.[1]
  const ordinal = digits === undefined ? 0 : Number(digits) - BASE
  return ordinal >= 1 ? ordinal : undefined
}

/** The number of every request on the log (I4): the order of the first start of each. */
export function requestNumbers(log: Log): ReadonlyMap<string, string> {
  const numbers = new Map<string, string>()
  for (const event of log) {
    const id = event.payload.instanceId
    if (event.type !== INSTANCE_STARTED || typeof id !== 'string' || numbers.has(id)) continue
    numbers.set(id, requestNumber(numbers.size + 1))
  }
  return numbers
}

const PLACEHOLDER = /\{([^{}]*)\}/g

/** The field keys that a subject template names, in order. */
export function titleKeys(template: string): readonly string[] {
  return [...template.matchAll(PLACEHOLDER)].map((match) => match[1]?.trim() ?? '')
}

/** What a request is worth: a number, and the currency when the form names one (ADR 0033). */
export type RequestAmount = { readonly value: number; readonly currency?: string }

/**
 * The amount that a decision on a request is about, from the answers that the
 * reader may see (I8): the largest one, because a total is never less than its
 * parts. Absent when there is none.
 */
export function amountOf(
  definition: FlowDefinition,
  shown: Readonly<Record<string, JsonValue>>
): RequestAmount | undefined {
  let most: RequestAmount | undefined
  for (const { key, control, currency } of definition.steps.flatMap(fieldsOf)) {
    const value = shown[key]
    if (control !== 'money' || typeof value !== 'number' || value <= (most?.value ?? 0)) continue
    most = { value, ...(currency === undefined ? {} : { currency }) }
  }
  return most
}

/** What the subject of one request needs. */
export type SubjectSource = {
  /** The request with its answers, and the live targets that name the reader now (AS-4). */
  readonly instance: Instance
  /** The definition, the events of the request and the grants of the reader. */
  readonly context: StatusContext
  /** The title of the form. */
  readonly form: string
  /** The steps that the request has reached; the first step always counts. */
  readonly reached: Iterable<string>
  /** The name of a person that an answer holds (ID-4). */
  readonly nameOf?: (id: ActorId) => string | undefined
}

/**
 * What a request is about, for one reader (I8, ADR 0021). The `title` template
 * of the definition gives it. Without one it is the title of the form and the
 * first text answer. An answer that no step of the reader shows is empty, and a
 * subject with nothing left is the title of the form.
 */
export function subjectOf(reader: ActorId, source: SubjectSource): string {
  const { instance, context, form } = source
  const { definition } = context
  const fields = new Map(definition.steps.flatMap(fieldsOf).map((field) => [field.key, field]))
  const wanted =
    definition.title === undefined
      ? fieldsOf(definition.steps[0] ?? { key: '', targets: [] }).filter(isText)
      : titleKeys(definition.title).flatMap((key) => fields.get(key) ?? [])
  // Rules cost time, so only a request with an answer to show runs them.
  if (!wanted.some(({ key }) => isAnswer(instance.values?.[key]))) return form
  const reached = new Set([definition.steps[0]?.key ?? '', ...source.reached])
  const shown = exportedValues(reader, instance, context, reached)
  const answer = (key: string): string => {
    const field = fields.get(key)
    return field === undefined ? '' : textOf(field, shown[key], source.nameOf)
  }
  if (definition.title === undefined) {
    const first = wanted.map(({ key }) => answer(key)).find((text) => text !== '')
    return first === undefined ? form : clip(`${form}: ${first}`, MAX_SUBJECT)
  }
  if (wanted.every(({ key }) => answer(key) === '')) return form
  const text = definition.title.replace(PLACEHOLDER, (_, key: string) => answer(key.trim()))
  return clip(text.replace(/\s+/g, ' ').trim(), MAX_SUBJECT)
}

/**
 * The answers that an email about a request holds for one reader (SE-2, I8, ADR
 * 0034): the ones that the form names in `emailFields`, as far as the steps of
 * the reader show them, in words.
 */
export function emailAnswers(
  reader: ActorId,
  { instance, context, reached, nameOf }: Omit<SubjectSource, 'form'>
): readonly (readonly [label: string, value: string])[] {
  const { steps, emailFields = [] } = context.definition
  if (emailFields.length === 0) return []
  const shown = exportedValues(
    reader,
    instance,
    context,
    new Set([steps[0]?.key ?? '', ...reached])
  )
  const fields = new Map(steps.flatMap(fieldsOf).map((field) => [field.key, field]))
  return emailFields.flatMap((key) => {
    const field = fields.get(key)
    const words =
      field === undefined ? '' : clip(answerWords(field, shown[key], nameOf), MAX_SUBJECT)
    return field === undefined || words === '' ? [] : [[field.label ?? humanize(key), words]]
  })
}

/**
 * The words that the subject of a request can have for any reader: the title of
 * the form, the template and the raw answers that it names. It decides which
 * requests are worth a closer look and is never shown, because it holds answers
 * that a reader may not see (I8).
 */
export function subjectWords(source: {
  readonly definition: FlowDefinition
  readonly form: string
  readonly values: Readonly<Record<string, JsonValue>>
  readonly nameOf?: SubjectSource['nameOf']
}): string {
  const { definition, form, values, nameOf } = source
  const keys = definition.title === undefined ? undefined : new Set(titleKeys(definition.title))
  const answers = definition.steps
    .flatMap(fieldsOf)
    .filter((field) => (keys === undefined ? isText(field) : keys.has(field.key)))
    .map((field) => textOf(field, values[field.key], nameOf))
  return [form, definition.title ?? '', ...answers].join('\n')
}

function isText(field: Field): boolean {
  return field.control === 'text' || field.control === 'long-text'
}

function isAnswer(value: JsonValue | undefined): boolean {
  return value !== undefined && value !== null && value !== ''
}

function textOf(
  field: Field,
  value: JsonValue | undefined,
  nameOf: SubjectSource['nameOf']
): string {
  // A signature is evidence and a file is a reference; neither says what a request is about.
  if (!isAnswer(value) || field.control === 'signature' || field.control === 'file') return ''
  if (field.control === 'user') return typeof value === 'string' ? (nameOf?.(value) ?? '') : ''
  return clip(
    String(valueCell(value) ?? '')
      .replace(/\s+/g, ' ')
      .trim(),
    MAX_ANSWER
  )
}

function clip(text: string, most: number): string {
  const letters = [...text]
  return letters.length <= most
    ? text
    : `${letters
        .slice(0, most - 1)
        .join('')
        .trimEnd()}…`
}
