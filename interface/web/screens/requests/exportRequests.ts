// The file of what the table shows: its rows in its order, with its columns.

import { type RequestFilter, type RequestRow, readAllRequests } from '../../data/requests.js'
import { csvOf, saveFile } from '../../lib/csv.js'
import type { RequestColumn } from './columns.js'

export async function exportShown(
  what: { readonly rows: readonly RequestRow[] } | { readonly filter: RequestFilter },
  columns: readonly RequestColumn[]
): Promise<number> {
  const fields = columns.flatMap((column) =>
    column.key.startsWith('field:') ? [column.key.slice('field:'.length)] : []
  )
  const rows = 'rows' in what ? what.rows : await readAllRequests(what.filter, fields)
  // A status that names the step in the table is two columns in a file.
  const wide = columns.flatMap((column) =>
    column.key !== 'status'
      ? [column]
      : [column, ...(STEP(columns) === undefined ? [] : [STEP(columns) as RequestColumn])]
  )
  const day = new Date().toLocaleDateString('sv-SE')
  saveFile(
    `requests-${day}.csv`,
    csvOf([
      wide.map((column) => column.label),
      ...rows.map((row) => wide.map((column) => column.text(row))),
    ])
  )
  return rows.length
}

const STEP = (shown: readonly RequestColumn[]): RequestColumn | undefined =>
  shown.some((column) => column.key === 'step')
    ? undefined
    : {
        key: 'step',
        label: 'Step',
        width: { type: 'pixel', value: 0 },
        cell: () => null,
        text: (row) => row.currentStep?.replaceAll('_', ' '),
      }
