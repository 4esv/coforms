// A table as a CSV file (RFC 4180) that a spreadsheet opens. Text that a
// spreadsheet would run as a formula gets an apostrophe in front, as the
// exports of the server do.

const FORMULA = /^\s*[=+\-@＝＋－＠]|^[\t\r]/
/** Spreadsheets read a file as UTF-8 when it starts with this mark. */
const BYTE_ORDER_MARK = '\uFEFF'

export type CsvCell = string | number | undefined

function cellOf(cell: CsvCell): string {
  if (cell === undefined) return ''
  if (typeof cell === 'number') return String(cell)
  const text = FORMULA.test(cell) ? `'${cell}` : cell
  return /[",;\r\n\t]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export const csvOf = (rows: readonly (readonly CsvCell[])[]): string =>
  BYTE_ORDER_MARK + rows.map((row) => `${row.map(cellOf).join(',')}\r\n`).join('')

/** Hand a text to the browser as a file. */
export function saveFile(name: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
