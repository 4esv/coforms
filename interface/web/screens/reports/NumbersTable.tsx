// A table of numbers: one row for a form, a step or a person. On a phone it is
// a list of names with one figure, and a selector for which.

import { List, ListItem } from '@astryxdesign/core/List'
import { Selector } from '@astryxdesign/core/Selector'
import { type ReactNode, useMemo, useState } from 'react'
import { type InsetColumn, type InsetOrder, InsetTable, inOrder } from '../../ui/inset.js'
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
  readonly sort?: InsetOrder
}): ReactNode {
  const { rows, columns, rowKey } = props
  const phone = usePhone()
  const [sort, setSort] = useState(props.sort)
  const [figure, setFigure] = useState(props.phoneFirst)
  const shape = useMemo<readonly InsetColumn<T>[]>(
    () =>
      columns.map(({ key, label, cell, by, width, text }) => ({
        key,
        label,
        cell,
        width: width === undefined ? proportional(1, { minWidth: 160 }) : pixel(width),
        align: text === true ? 'start' : 'end',
        ...(by === undefined ? {} : { by }),
      })),
    [columns]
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
          {inOrder(rows, shape, sort).map((row) => (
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
  return (
    <InsetTable
      label={props.label}
      rows={rows}
      rowKey={rowKey}
      columns={shape}
      narrow={props.narrow === true}
      {...(props.sort === undefined ? {} : { order: props.sort })}
      phone={(row) => ({ title: name?.cell(row) })}
    />
  )
}
