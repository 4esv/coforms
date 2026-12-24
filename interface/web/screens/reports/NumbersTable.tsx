// A table of numbers: one row for a form, a step or a person. It sorts what it
// has, since the whole of it is on the page. On a phone it is a list of names
// with one figure, and a selector for which.

import { List, ListItem } from '@astryxdesign/core/List'
import { Selector } from '@astryxdesign/core/Selector'
import {
  Table,
  type TableColumn,
  type TablePlugin,
  useTableSortable,
} from '@astryxdesign/core/Table'
import { type ReactNode, useMemo, useState } from 'react'
import { pixel, proportional, usePhone } from '../../ui/table.js'
import css from './reports.module.css'

export interface NumberColumn<T> {
  readonly key: string
  readonly label: string
  readonly cell: (row: T) => ReactNode
  /** What it sorts by; absent, the column does not sort. */
  readonly by?: (row: T) => number | string | undefined
  /** In pixels; without one it takes the room that is left. */
  readonly width?: number
  readonly text?: boolean
}

type Row<T> = T & Record<string, unknown>

export function NumbersTable<T extends object>(props: {
  readonly label: string
  readonly rows: readonly T[]
  readonly rowKey: (row: T) => string
  /** The first one names the row. */
  readonly columns: readonly NumberColumn<T>[]
  /** The figure that a phone shows first. */
  readonly phoneFirst: string
  /** Under the name, on a phone. */
  readonly phoneDetail?: (row: T) => ReactNode
  /** Few and short columns: the table does not take the whole width. */
  readonly narrow?: boolean
  readonly sort?: { readonly key: string; readonly descending: boolean }
}): ReactNode {
  const { rows, columns, rowKey } = props
  const phone = usePhone()
  const [sort, setSort] = useState(props.sort)
  const [figure, setFigure] = useState(props.phoneFirst)
  const sorted = useMemo(() => {
    const by = columns.find((column) => column.key === sort?.key)?.by
    if (by === undefined || sort === undefined) return [...rows] as Row<T>[]
    const turn = sort.descending ? -1 : 1
    return [...rows].sort((a, b) => {
      const [one, other] = [by(a), by(b)]
      // A row without a value comes last in both directions.
      if (one === undefined || other === undefined) {
        return Number(one === undefined) - Number(other === undefined)
      }
      return typeof one === 'number' && typeof other === 'number'
        ? (one - other) * turn
        : String(one).localeCompare(String(other)) * turn
    }) as Row<T>[]
  }, [rows, columns, sort])
  const sortable = useTableSortable<Row<T>>({
    sort:
      sort === undefined
        ? []
        : [{ sortKey: sort.key, direction: sort.descending ? 'descending' : 'ascending' }],
    allowUnsortedState: false,
    onSortChange: (next) => {
      const first = next[0]
      if (first === undefined) return
      // Numbers start with the largest, names with A.
      const other = first.sortKey !== sort?.key
      const text = columns.find((column) => column.key === first.sortKey)?.text === true
      setSort({
        key: first.sortKey,
        descending: other ? !text : first.direction === 'descending',
      })
    },
  })
  // The arrow of an order stands before the heading of a number, so the
  // heading ends where its numbers end.
  const ends = useMemo<TablePlugin<Row<T>>>(
    () => ({
      transformHeaderCell: (cell, column) => ({
        ...cell,
        htmlProps: {
          ...cell.htmlProps,
          ...({ 'data-end': column.align === 'end' ? '' : undefined } as object),
        },
      }),
    }),
    []
  )
  const [name, ...figures] = columns
  if (phone) {
    const shown = figures.find((column) => column.key === figure) ?? figures[0]
    return (
      <div className={css.phoneNumbers}>
        <Selector
          label={`Figure of ${props.label}`}
          isLabelHidden
          value={shown?.key ?? ''}
          onChange={(value: string | null) => {
            if (value === null) return
            setFigure(value)
            const column = figures.find((entry) => entry.key === value)
            if (column?.by !== undefined) setSort({ key: value, descending: column.text !== true })
          }}
          options={figures.map((column) => ({ value: column.key, label: column.label }))}
        />
        <List
          hasDividers
          edge="flush"
          density="balanced"
          aria-label={`${props.label}, ${shown?.label}`}
        >
          {sorted.map((row) => (
            <ListItem
              key={rowKey(row)}
              data-number-row={rowKey(row)}
              label={name?.cell(row)}
              {...(props.phoneDetail === undefined ? {} : { description: props.phoneDetail(row) })}
              endContent={<span className="tnum">{shown?.cell(row)}</span>}
            />
          ))}
        </List>
      </div>
    )
  }
  const shape: TableColumn<Row<T>>[] = columns.map((column) => ({
    key: column.key,
    header: column.label,
    width: column.width === undefined ? proportional(1) : pixel(column.width),
    align: column.text === true ? 'start' : 'end',
    ...(column.by === undefined ? {} : { sortable: { sortKey: column.key } }),
    renderCell: (row: T) => column.cell(row),
  }))
  return (
    <div className={props.narrow === true ? `${css.table} ${css.narrow}` : css.table}>
      <Table
        data={sorted}
        columns={shape}
        idKey={(row: T) => rowKey(row)}
        density="compact"
        textOverflow="truncate"
        hasHover
        aria-label={props.label}
        plugins={{ sortable, ends }}
      />
    </div>
  )
}
