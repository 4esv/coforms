// VT-9, FM-3, VT-4, I6, I8: the submissions of a flow as a CSV file (RFC 4180).
//
// A cell never runs in a spreadsheet: text that starts like a formula gets an
// apostrophe in front, which a spreadsheet hides and shows as text.

import { type FlowDefinition, fieldsOf, type JsonValue } from './definition.js'
import type { ActorId } from './operation.js'
import { evaluateRules } from './rules.js'

/** What a spreadsheet reads as the start of a formula, also behind spaces and in the wide forms. */
const FORMULA = /^\s*[=+\-@＝＋－＠]|^[\t\r]/

/**
 * The same inside a text, after a semicolon, a tab or a line break. Where the
 * decimal sign is a comma, a spreadsheet splits a file at semicolons and does
 * not see our quotes, so what follows starts a cell. Only a call, a link to
 * another file or a command can do harm; a list with hyphens stays as it is.
 */
const INNER_FORMULA = /([;\t\r\n][ \u00a0"]*)(?=[=+\-@＝＋－＠][^;\t\r\n]*[(|!])/g

/** A cell before it is written; undefined and null are empty. */
export type Cell = string | number | boolean | null | undefined

/** One line of the file. A number stays a number, so a negative one is no formula. */
export function csvLine(cells: readonly Cell[]): string {
  return `${cells.map(csvCell).join(',')}\r\n`
}

function csvCell(cell: Cell): string {
  if (cell === undefined || cell === null) return ''
  if (typeof cell !== 'string') return String(cell)
  const start = FORMULA.test(cell) ? `'${cell}` : cell
  const text = start.replace(INNER_FORMULA, "$1'")
  return /[",;\r\n\t]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/**
 * One form value as one cell. A list of choices is joined with "; ". A
 * repeating field has a line for each row, and a row reads "key: value; key: value".
 */
export function valueCell(value: JsonValue | undefined): Cell {
  if (value === undefined || value === null || typeof value !== 'object') return value
  if (!isList(value)) return recordText(value)
  const rows = value.some((entry) => typeof entry === 'object' && entry !== null)
  return value.map(flatText).join(rows ? '\n' : '; ')
}

function recordText(record: Readonly<Record<string, JsonValue>>): string {
  return Object.entries(record)
    .map(([key, value]) => `${key}: ${flatText(value)}`)
    .join('; ')
}

function flatText(value: JsonValue): string {
  if (value === null) return ''
  if (typeof value !== 'object') return String(value)
  return isList(value) ? value.map(flatText).join(', ') : recordText(value)
}

function isList(value: JsonValue): value is readonly JsonValue[] {
  return Array.isArray(value)
}

/**
 * The values of one submission that a reader may see (FM-3, I8), when they may
 * read the submission at all: what the steps that it reached show them, less
 * the fields that those steps hide. It is the rule of the instance read for
 * each of those steps. A rule that gives no answer shows nothing of its step.
 */
export function exportedValues(
  actor: ActorId,
  definition: FlowDefinition,
  values: Readonly<Record<string, JsonValue>>,
  reached: ReadonlySet<string>
): Readonly<Record<string, JsonValue>> {
  const shown: Record<string, JsonValue> = {}
  for (const step of definition.steps) {
    if (!reached.has(step.key)) continue
    let state: ReturnType<typeof evaluateRules>
    try {
      state = evaluateRules(step, values, actor)
    } catch {
      continue
    }
    for (const { key } of fieldsOf(step)) {
      const field = state.fields[key]
      if (field?.visible && !field.skipped && key in values) shown[key] = values[key]
    }
  }
  return shown
}
