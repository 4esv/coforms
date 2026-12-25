// FM-1, OU-1: the table that a repeating section is. The definition gives the
// section one label and no columns, so they come from the rows, in the order that
// the label lists them: "Line items: description, quantity and unit price". The
// interface reads the rows the same way (interface/web/ui/form/rows.ts). Pure.

import type { JsonValue } from './definition.js'
import { humanize } from './wording.js'

export type Row = Readonly<Record<string, JsonValue>>
export type RowColumn = {
  readonly key: string
  readonly label: string
  readonly kind: 'text' | 'number' | 'money'
}

/** A repeating section as a reader sees it. */
export type RowTable = {
  readonly title: string
  readonly columns: readonly RowColumn[]
  readonly rows: readonly Row[]
  /** The amount of each row when it is a quantity times a price, and what they add up to. */
  readonly amounts?: readonly number[]
  readonly total?: number
}

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isBlank = (value: JsonValue | undefined): boolean =>
  value === undefined || value === null || value === ''

const MONEY = /(^|_)(price|cost|amount|total|fees?|value|salary)$/

export function tableOf(label: string, value: JsonValue | undefined): RowTable {
  const list: readonly JsonValue[] = Array.isArray(value) ? value : []
  const rows = list
    .map((row): Row => (isRow(row) ? row : { text: row }))
    .filter((row) => Object.values(row).some((cell) => !isBlank(cell)))
  const { title, listed } = splitLabel(label)
  const place = (key: string): number =>
    listed.includes(key) ? listed.indexOf(key) : listed.length
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))].sort(
    (a, b) => place(a) - place(b)
  )
  const columns = keys.map((key): RowColumn => {
    const cells = rows.map((row) => row[key]).filter((cell) => !isBlank(cell))
    const numeric = cells.length > 0 && cells.every((cell) => typeof cell === 'number')
    const kind = !numeric ? 'text' : MONEY.test(key) ? 'money' : 'number'
    return { key, label: humanize(key), kind }
  })
  // Without a list in the label the words come first, then what is counted.
  if (listed.length === 0) {
    columns.sort((a, b) => Number(a.kind !== 'text') - Number(b.kind !== 'text'))
  }
  return { title, columns, rows, ...sumOf(columns, rows) }
}

/** The keys of the columns that the label of a section lists; none where it lists none. */
export const listedColumns = (label: string): readonly string[] => splitLabel(label).listed

/** The name of the section, and the keys of the columns that its label lists. */
function splitLabel(label: string): { readonly title: string; readonly listed: readonly string[] } {
  const [, title, rest = ''] = /^([^:]+):\s*(.+)$/.exec(label) ?? []
  const words = rest.replace(/\.$/, '').split(/,\s*(?:and\s+)?|\s+and\s+/)
  const plain = words.length > 1 && words.every((word) => /^\p{L}[\p{L}\d -]{0,40}$/u.test(word))
  if (title === undefined || !plain) return { title: label, listed: [] }
  return {
    title,
    listed: words.map((word) =>
      word
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_')
    ),
  }
}

function sumOf(
  columns: readonly RowColumn[],
  rows: readonly Row[]
): Pick<RowTable, 'amounts' | 'total'> {
  const [price, ...others] = columns.filter(({ kind }) => kind === 'money')
  if (price === undefined || others.length > 0) return {}
  const quantity = columns.find(({ key }) => /^(quantity|qty)$/.test(key))
  const each = quantity !== undefined && /(price|rate)$/.test(price.key)
  const number = (cell: JsonValue | undefined): number => (typeof cell === 'number' ? cell : 0)
  const cents = (value: number): number => Math.round(value * 100) / 100
  const amounts = rows.map((row) =>
    cents(number(row[price.key]) * (each ? number(row[quantity.key]) : 1))
  )
  const total = cents(amounts.reduce((sum, amount) => sum + amount, 0))
  return each ? { amounts, total } : { total }
}
