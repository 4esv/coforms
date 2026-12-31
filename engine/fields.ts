// Issue #74, FM-1, FM-4, I6, A3: the form controls and their validation.
//
// FM-1, FM-8: a form field is one of seventeen controls, from free text to a
// signature. FM-4: the server runs all rules and validation again at each
// submission and does not trust client state, so the check lives in the engine.
// validateField is pure and deterministic (I6): it reads only its two
// arguments, never the clock or a random source. The value of a choice control
// comes from the field's option list.

import type { ControlType, Field } from './definition.js'
import { fileValue } from './files.js'
import { readMark } from './signature.js'

/** One validation failure: the path of the field and the reason (FM-1, FM-4). */
export type FieldError = {
  /** The path of the field that failed, so a submission can name it (FM-1). */
  readonly path: string
  /** A short reason, for the message that the submission shows. */
  readonly message: string
}

/**
 * Validate one submitted value against one field (FM-1, FM-4). It returns the
 * failure that names the field path, or `undefined` when the value fits the
 * control. The function is pure and deterministic (I6).
 */
export function validateField(field: Field, value: unknown): FieldError | undefined {
  // The length of a text comes first: a pattern reads a long one again and again (FM-4).
  const long = typeof value === 'string' ? tooLong(field.control, value) : undefined
  const message =
    long ?? check(field.control, field.options, value) ?? tooLong(field.control, value)
  return message === undefined ? undefined : { path: field.key, message }
}

/**
 * The longest value of a field, in characters (FM-4). Whoever reads a submission
 * and every PDF of it carries each value, so one paste must not hold the server.
 * Raising a limit is compatible, lowering one is not.
 */
export const LONGEST = {
  /** A value on one line. */
  line: 2_000,
  /** A long text, about 20 pages. */
  text: 50_000,
  /** All the rows of a repeating section together, as JSON. */
  rows: 200_000,
} as const

/** The reason a value is too long for its control, or `undefined`. A signature has limits of its own. */
function tooLong(control: ControlType, value: unknown): string | undefined {
  const [length, limit] =
    control === 'repeating'
      ? [JSON.stringify(value).length, LONGEST.rows]
      : typeof value === 'string'
        ? [value.length, control === 'long-text' ? LONGEST.text : LONGEST.line]
        : [0, 0]
  if (length <= limit) return undefined
  const [has, may] = [length, limit].map((count) => count.toLocaleString('en-US'))
  return `is too long: ${has} characters, and the limit is ${may}`
}

/**
 * Whether a value passes the longest one that a submission may hold. A draft may
 * hold it, as it holds any answer that is not finished, and nobody prints it.
 */
export function isOverLimit({ control }: Pick<Field, 'control'>, value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return tooLong(control, value) !== undefined
  return JSON.stringify(value).length > LONGEST.rows
}

/** The date form that a `date` control accepts (FM-1): ISO 8601, day precision. */
const DATE = /^\d{4}-\d{2}-\d{2}$/

/** The email form that an `email` control accepts (FM-1). */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The phone form that a `phone` control accepts (FM-1): an optional plus, digits and separators. */
const PHONE = /^\+?[0-9][0-9 ()-]*$/

/** The reason a value does not fit a control, or `undefined` when it does (FM-1). */
function check(
  control: ControlType,
  options: readonly string[] | undefined,
  value: unknown
): string | undefined {
  switch (control) {
    case 'text':
    case 'long-text':
      return typeof value === 'string' ? undefined : 'must be text'
    case 'number':
    case 'money':
      return typeof value === 'number' && Number.isFinite(value) ? undefined : 'must be a number'
    case 'date':
      return typeof value === 'string' && DATE.test(value)
        ? undefined
        : 'must be a date (YYYY-MM-DD)'
    case 'select':
    case 'radio':
      return isOption(options, value) ? undefined : 'must be one of the field options'
    case 'multi-select':
      if (!isOptionList(options, value)) return 'must be a list of the field options'
      // The page cannot choose one twice, and thousands of them pass every limit of length.
      return new Set(value).size === value.length ? undefined : 'names an option twice'
    case 'checkbox':
      return typeof value === 'boolean' ? undefined : 'must be true or false'
    case 'yes-no':
      return value === 'yes' || value === 'no' ? undefined : 'must be yes or no'
    case 'email':
      return typeof value === 'string' && EMAIL.test(value) ? undefined : 'must be an email address'
    case 'phone':
      return typeof value === 'string' && PHONE.test(value) ? undefined : 'must be a phone number'
    case 'file':
      // An older value is a bare name; a value with a content says what the content is (ADR 0031).
      return (typeof value === 'string' && value.length > 0) || fileValue(value) !== undefined
        ? undefined
        : 'must be a file reference'
    case 'user':
      return typeof value === 'string' && value.length > 0 ? undefined : 'must be a principal'
    case 'static':
      return value === undefined ? undefined : 'is static text and takes no value'
    case 'repeating':
      return Array.isArray(value) && value.every(isRecord) ? undefined : 'must be a list of records'
    case 'signature': {
      // What a client sends is a mark; the engine makes the signature (ADR 0020).
      const mark = readMark(value)
      return typeof mark === 'string' ? mark : undefined
    }
  }
}

/**
 * Whether a value answers a required question (FM-4), as the page asks it: a box
 * is ticked, a list has a choice and a table has a row with something in it.
 * `false`, `[]`, a row of blanks and spaces are values that say nothing; 0 and
 * "no" are answers. tools/required-answers.test.ts holds the page against it.
 */
export function isAnswered(control: ControlType, value: unknown): boolean {
  if (isBlank(value)) return false
  if (control === 'checkbox') return value === true
  if (control !== 'repeating' || !Array.isArray(value)) {
    return !Array.isArray(value) || value.length > 0
  }
  return value.some((row) =>
    isRecord(row) ? Object.values(row).some((cell) => !isBlank(cell)) : !isBlank(row)
  )
}

/**
 * Whether a required question is still open on a step (FM-4). An open request can
 * hold an unticked box or an empty table from before `isAnswered` was the rule.
 * A person who cannot change it there could not repair it, so only a value that
 * is not there at all stops them.
 */
export function lacksAnswer(control: ControlType, value: unknown, mayAnswer: boolean): boolean {
  return mayAnswer
    ? !isAnswered(control, value)
    : value === undefined || value === null || value === ''
}

const isBlank = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '')

/** Whether the value is one of the field's options (FM-1). */
function isOption(options: readonly string[] | undefined, value: unknown): boolean {
  return typeof value === 'string' && (options ?? []).includes(value)
}

/** Whether the value is a list of the field's options (FM-1). */
function isOptionList(
  options: readonly string[] | undefined,
  value: unknown
): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => isOption(options, entry))
}

/** A JSON object: not null and not an array. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
