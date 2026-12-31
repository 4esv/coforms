// The columns of a repeating section. The definition gives the section one
// label and no columns, so they come from the rows it holds, else from the
// label when that lists them: "Line items: description, quantity and unit
// price". Pure.

import type { FormField, JsonValue } from '../../../app/form.js'
import { humanize } from '../../../app/format.js'

export type Row = Readonly<Record<string, JsonValue>>
export type ColumnKind = 'text' | 'number' | 'money'

export interface RowColumn {
  readonly key: string
  readonly label: string
  readonly kind: ColumnKind
}

/** The one column of a row that a person typed as plain words (FM-1). */
export const TEXT_COLUMN = 'text'

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The rows of a stored value; a plain word becomes a row of one column. */
export const rowsOf = (value: JsonValue | undefined): readonly Row[] =>
  (Array.isArray(value) ? (value as readonly JsonValue[]) : []).map((row) =>
    isRow(row) ? row : { [TEXT_COLUMN]: row === null ? '' : String(row) }
  )

const MONEY = /(^|_)(price|cost|amount|total|fee|fees|value|salary)$/
const NUMBER = /(^|_)(quantity|qty|count|hours|days|nights|number_of_\w+)$/

/** The name of a repeating section, and the columns that its label lists. */
export function labelledColumns(field: Pick<FormField, 'key' | 'label'>): {
  readonly title: string
  readonly columns: readonly string[]
} {
  const label = field.label ?? humanize(field.key)
  const split = /^([^:]+):\s*(.+)$/.exec(label)
  if (split === null) return { title: label, columns: [] }
  const columns = (split[2] ?? '')
    .replace(/\.$/, '')
    .split(/,\s*(?:and\s+)?|\s+and\s+/)
    .map((word) => word.trim())
    .filter(Boolean)
  return columns.length > 1 && columns.every((word) => /^[\p{L}][\p{L}\d -]{0,40}$/u.test(word))
    ? { title: split[1] ?? label, columns }
    : { title: label, columns: [] }
}

const keyOf = (word: string): string =>
  word
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, '_')
    .replace(/^_|_$/g, '')

/** The columns of a section with these rows. */
export function columnsOf(
  field: Pick<FormField, 'key' | 'label'>,
  rows: readonly Row[]
): readonly RowColumn[] {
  const held = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  const listed = labelledColumns(field).columns.map(keyOf)
  const place = (key: string): number => {
    const at = listed.indexOf(key)
    return at === -1 ? listed.length : at
  }
  // A stored row does not keep the order of its columns, so the label gives it back.
  const keys =
    held.length > 0
      ? held.toSorted((a, b) => place(a) - place(b))
      : listed.length > 0
        ? listed
        : [TEXT_COLUMN]
  const columns = keys.map((key) => {
    const values = rows.map((row) => row[key]).filter((value) => value !== '' && value != null)
    const numeric =
      values.length > 0 ? values.every((value) => typeof value === 'number') : undefined
    const kind: ColumnKind =
      numeric === false
        ? 'text'
        : MONEY.test(key)
          ? 'money'
          : numeric === true || NUMBER.test(key)
            ? 'number'
            : 'text'
    return { key, label: humanize(key), kind }
  })
  // Without a list in the label the words come first, then what is counted.
  return listed.length > 0
    ? columns
    : columns.toSorted((a, b) => Number(a.kind !== 'text') - Number(b.kind !== 'text'))
}

/** A new row with every column and no answer. */
export const blankRow = (columns: readonly RowColumn[]): Row =>
  Object.fromEntries(columns.map(({ key, kind }) => [key, kind === 'text' ? '' : null]))

const isBlank = (value: JsonValue | undefined): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '')

/** The rows that hold an answer: an empty row is not sent. */
export const filledRows = (rows: readonly Row[]): readonly Row[] =>
  rows.filter((row) => Object.values(row).some((value) => !isBlank(value)))

/** What stands under the rows: an amount for each row when it has a quantity and a price. */
export interface RowTotals {
  /** The column that adds up. */
  readonly column: string
  /** The amount of each row, when it is a quantity times a price and not a column itself. */
  readonly amounts: readonly number[] | undefined
  readonly total: number
}

export function totalsOf(
  columns: readonly RowColumn[],
  rows: readonly Row[]
): RowTotals | undefined {
  const money = columns.filter((column) => column.kind === 'money')
  const price = money[0]
  if (price === undefined || money.length !== 1) return undefined
  const quantity = columns.find((column) => /^(quantity|qty)$/.test(column.key))
  const number = (value: JsonValue | undefined): number => (typeof value === 'number' ? value : 0)
  const perUnit = quantity !== undefined && /(price|rate)$/.test(price.key)
  // Cents, so that a sum of amounts ends where an adding machine ends.
  const amounts = rows.map(
    (row) =>
      Math.round(number(row[price.key]) * (perUnit ? number(row[quantity.key]) : 1) * 100) / 100
  )
  const total = Math.round(amounts.reduce((sum, amount) => sum + amount, 0) * 100) / 100
  return { column: price.key, amounts: perUnit ? amounts : undefined, total }
}

/**
 * Whether another amount of the same part of the form says the total of these
 * rows already: a purchase has a "Total" under its line items, and one of the
 * two is enough. While they differ, both show.
 */
export function totalIsStated(
  rows: Pick<FormField, 'key' | 'label'>,
  value: JsonValue | undefined,
  part: readonly { readonly control: string; readonly value: JsonValue | undefined }[]
): boolean {
  const filled = filledRows(rowsOf(value))
  const totals = totalsOf(columnsOf(rows, filled), filled)
  return (
    totals !== undefined &&
    part.some((field) => field.control === 'money' && field.value === totals.total)
  )
}
