// A table inside a page: it grows with its rows, and the page scrolls. It holds
// all of its rows, so it sorts them itself. The heading, the cells and the
// ellipsis are those of the DataTable. On a phone it is a list.

import { List, ListItem } from '@astryxdesign/core/List'
import {
  Table,
  type TableColumn,
  type TablePlugin,
  useTableSelection,
  useTableSortable,
} from '@astryxdesign/core/Table'
import { type ReactNode, useMemo, useRef, useState } from 'react'
import { layout, useFit, useMeasuredWidth } from './fit.js'
import { type DataColumn, headingThatSorts, showWhole, usePhone } from './table.js'
import css from './table.module.css'

export interface InsetColumn<T> extends Omit<DataColumn<T>, 'sort' | 'locked'> {
  /** What it sorts by; absent, the column does not sort. */
  readonly by?: (row: T) => number | string | undefined
}

export interface InsetOrder {
  readonly key: string
  readonly descending: boolean
}

/** The rows in an order; one without a value comes last in both directions. */
export function inOrder<T>(
  rows: readonly T[],
  columns: readonly InsetColumn<T>[],
  order: InsetOrder | undefined
): T[] {
  const by = columns.find((column) => column.key === order?.key)?.by
  if (by === undefined || order === undefined) return [...rows]
  const turn = order.descending ? -1 : 1
  return [...rows].sort((a, b) => {
    const [one, other] = [by(a), by(b)]
    if (one === undefined || other === undefined) {
      return Number(one === undefined) - Number(other === undefined)
    }
    return typeof one === 'number' && typeof other === 'number'
      ? (one - other) * turn
      : String(one).localeCompare(String(other)) * turn
  })
}

/** The look of a table in a page, around a plain `table` that has a shape of its own. */
export function InsetFrame(props: {
  readonly children: ReactNode
  /** Few and short columns: the table does not take the whole width. */
  readonly narrow?: boolean
  /** A cell can hold several lines, so the rows are as high as their words. */
  readonly lines?: boolean
}): ReactNode {
  return (
    <div
      className={`${css.grid} ${css.inset}`}
      data-narrow={props.narrow === true ? '' : undefined}
      data-lines={props.lines === true ? '' : undefined}
      onPointerOver={showWhole}
    >
      {props.children}
    </div>
  )
}

export function InsetTable<T extends object>(props: {
  readonly label: string
  readonly rows: readonly T[]
  readonly rowKey: (row: T) => string
  readonly columns: readonly InsetColumn<T>[]
  readonly order?: InsetOrder
  readonly narrow?: boolean
  readonly phone: (row: T) => {
    readonly title: ReactNode
    readonly detail?: ReactNode
    readonly fact?: ReactNode
    readonly href?: string
  }
  /** Rows can be chosen, those that the reader may change. */
  readonly select?: {
    readonly can: (row: T) => boolean
    readonly label: (row: T) => string
    readonly chosen: ReadonlySet<string>
    readonly onChoose: (next: Set<string>) => void
  }
}): ReactNode {
  type Row = T & Record<string, unknown>
  const { select, rowKey } = props
  const phone = usePhone()
  const region = useRef<HTMLDivElement>(null)
  const [width, watch] = useMeasuredWidth()
  const [order, setOrder] = useState(props.order)
  const rows = useMemo(
    () => inOrder(props.rows, props.columns, order) as Row[],
    [props.rows, props.columns, order]
  )
  const wanted = props.columns
    .filter((column) => column.hidden !== true)
    .map((column) => ({ ...column, ...(column.by === undefined ? {} : { sort: column.key }) }))
  const room = width - (select === undefined ? 0 : 40)
  const { natural, gone } = useFit({
    region,
    columns: wanted,
    rows: phone ? undefined : rows,
    room,
  })
  const left = new Set(gone.split(' '))
  const stay = wanted.filter((column) => !left.has(column.key))
  const sizes = layout(stay, room, natural)
  const free = rows.filter((row) => select?.can(row) === true).map(rowKey)
  const chosen = free.filter((key) => select?.chosen.has(key) === true).length
  const selection = useTableSelection<Row>({
    getIsItemSelected: (row) => select?.chosen.has(rowKey(row)) === true,
    getIsItemEnabled: (row) => select?.can(row) === true,
    onSelectItem: ({ item, isSelected }) => {
      const next = new Set(select?.chosen)
      isSelected ? next.add(rowKey(item)) : next.delete(rowKey(item))
      select?.onChoose(next)
    },
    onSelectAll: ({ isAllSelected }) => select?.onChoose(new Set(isAllSelected ? free : [])),
    getIsAllSelected: () => free.length > 0 && chosen === free.length,
    getIsIndeterminate: () => chosen > 0 && chosen < free.length,
    getRowLabel: (row) => select?.label(row) ?? '',
  })
  const sortable = useTableSortable<Row>({
    sort:
      order === undefined
        ? []
        : [{ sortKey: order.key, direction: order.descending ? 'descending' : 'ascending' }],
    allowUnsortedState: false,
    onSortChange: (next) => {
      const first = next[0]
      if (first === undefined) return
      // Numbers start with the largest, names with A.
      const other = first.sortKey !== order?.key
      const number = props.columns.find((column) => column.key === first.sortKey)?.align === 'end'
      setOrder({
        key: first.sortKey,
        descending: other ? number : first.direction === 'descending',
      })
    },
  })
  const row = useMemo<TablePlugin<Row>>(
    () => ({
      transformHeaderCell: headingThatSorts,
      transformBodyRow: (cell, item) => ({
        ...cell,
        htmlProps: { ...cell.htmlProps, ...({ 'data-row': rowKey(item) } as object) },
      }),
    }),
    [rowKey]
  )
  if (phone) {
    return (
      <List hasDividers density="balanced" edge="flush" aria-label={props.label}>
        {rows.map((entry) => {
          const { title, detail, fact, href } = props.phone(entry)
          return (
            <ListItem
              key={rowKey(entry)}
              data-row={rowKey(entry)}
              label={title}
              {...(detail === undefined ? {} : { description: detail })}
              {...(href === undefined ? {} : { href })}
              endContent={fact}
            />
          )
        })}
      </List>
    )
  }
  const shape: TableColumn<Row>[] = stay.map((column) => ({
    key: column.key,
    header: column.label === '' ? <span className="sr-only">Actions</span> : column.label,
    width: sizes.get(column.key) ?? column.width,
    align: column.align ?? 'start',
    ...(column.by === undefined ? {} : { sortable: { sortKey: column.key } }),
    renderCell: (entry: T) => column.cell(entry),
  }))
  return (
    <div
      ref={(element) => {
        region.current = element
        watch(element)
      }}
      className={`${css.grid} ${css.inset}`}
      data-narrow={props.narrow === true ? '' : undefined}
      onPointerOver={showWhole}
      onFocusCapture={showWhole}
    >
      <Table
        data={rows}
        columns={shape}
        idKey={(entry: T) => rowKey(entry)}
        density="compact"
        textOverflow="truncate"
        hasHover
        aria-label={props.label}
        plugins={{
          ...(wanted.some((column) => column.by !== undefined) ? { sortable } : {}),
          ...(select === undefined ? {} : { selection }),
          row,
        }}
      />
    </div>
  )
}
