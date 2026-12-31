// FM-2: the rows of a condition: a field, a comparison and a value. "Is
// answered" is a row too, which the engine reads as the truth of the answer.
// Pure: the editor draws these, and the definition holds the condition.

import { answeredKey } from '../../../../app/builder/edits.js'
import {
  type BuilderField,
  type BuilderModel,
  CHOICE_CONTROLS,
  type CompareOp,
  type Condition,
  conditionOf,
  type Literal,
  optionList,
} from '../../../../app/builder/model.js'
import { readableFields } from '../workflow/condition.js'

export type RowOp = CompareOp | 'answered' | 'unanswered'
export interface Row {
  readonly left: string
  readonly op: RowOp
  readonly right: Literal
}

/** Whether a row asks only if there is an answer, and so has no value. */
export const asksForAnswer = (op: RowOp): boolean => op === 'answered' || op === 'unanswered'

const WORDS: Readonly<Record<RowOp, string>> = {
  '==': 'is',
  '!=': 'is not',
  '>': 'is more than',
  '>=': 'is at least',
  '<': 'is less than',
  '<=': 'is at most',
  in: 'is one of',
  answered: 'is answered',
  unanswered: 'is not answered',
}
const DATE_WORDS: Partial<Record<RowOp, string>> = {
  '>': 'is after',
  '>=': 'is on or after',
  '<': 'is before',
  '<=': 'is on or before',
}

export const wordsOfOp = (op: RowOp, field: BuilderField | undefined): string =>
  (field?.control === 'date' ? DATE_WORDS[op] : undefined) ?? WORDS[op]

/** The comparisons that make sense for a field, with their words. */
export function opsOf(
  field: BuilderField | undefined
): readonly (readonly [op: RowOp, words: string])[] {
  const control = field?.control
  const say = (...ops: readonly RowOp[]): readonly (readonly [RowOp, string])[] =>
    ops.map((op) => [op, wordsOfOp(op, field)])
  if (control === undefined) return say('==', '!=')
  if (control === 'checkbox' || control === 'yes-no') return say('==')
  // Nought is an answer that the engine reads as none, so an amount is compared.
  if (control === 'number' || control === 'money') return say('==', '!=', '>', '>=', '<', '<=')
  if (control === 'date') return say('==', '!=', '>', '>=', '<', '<=', 'answered', 'unanswered')
  if (CHOICE_CONTROLS.has(control)) return say('==', '!=', 'in', 'answered', 'unanswered')
  return say('answered', 'unanswered', '==', '!=')
}

/** The value that a comparison with a field starts with. */
export function firstValue(field: BuilderField | undefined): Literal {
  if (field === undefined) return ''
  if (field.control === 'checkbox') return true
  if (field.control === 'yes-no') return 'yes'
  if (field.control === 'number' || field.control === 'money') return 0
  return CHOICE_CONTROLS.has(field.control) ? (optionList(field)[0] ?? '') : ''
}

/** What a condition of a step can read: what was asked by then, without the field that it is about. */
export const readableIn = (
  model: BuilderModel,
  index: number,
  without?: string
): readonly BuilderField[] =>
  readableFields(model, index, true)
    .filter((entry) => entry.key !== without)
    .map((entry) => entry.field)

/** A row on a field, with the comparison that people mean first. */
export const rowOn = (field: BuilderField): Row => {
  const right = firstValue(field)
  const op =
    right === 0 ? '>' : right !== '' ? '==' : CHOICES.has(field.control) ? '==' : 'answered'
  return { left: field.key, op, right }
}
const CHOICES: ReadonlySet<string> = new Set([...CHOICE_CONTROLS, 'checkbox', 'yes-no'])

/** The row that a new condition offers: a choice of the same step first. Undefined when nothing can be read. */
export function firstRow(model: BuilderModel, index: number, without?: string): Row | undefined {
  const others = readableIn(model, index, without)
  const field = others.find((entry) => CHOICES.has(entry.control)) ?? others[0]
  return field === undefined ? undefined : rowOn(field)
}

function rowOf(condition: Condition): Row | undefined {
  if (condition.kind === 'compare')
    return { left: condition.left, op: condition.op, right: condition.right }
  const given = answeredKey(condition)
  if (given !== undefined) return { left: given, op: 'answered', right: '' }
  const none = condition.kind === 'not' ? answeredKey(condition.item) : undefined
  return none === undefined ? undefined : { left: none, op: 'unanswered', right: '' }
}

/** The rows of a condition; undefined when it is more than rows can draw. */
export function rowsOf(condition: Condition): readonly Row[] | undefined {
  const parts = condition.kind === 'group' ? condition.items : [condition]
  const rows = parts.map(rowOf)
  return rows.every((row): row is Row => row !== undefined) ? rows : undefined
}

/** The condition that a row stands for. */
export function unrowed({ left, op, right }: Row): Condition {
  if (op !== 'answered' && op !== 'unanswered') return { kind: 'compare', left, op, right }
  const given = conditionOf({ '!!': [{ var: left }] })
  return op === 'answered' ? given : { kind: 'not', item: given }
}
