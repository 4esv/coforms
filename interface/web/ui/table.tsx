// The table of records: Astryx Table with what every list of the product needs
// around it. Sorting and paging are the server's and the selection is the
// caller's. On a phone the same rows are a list with the facts that decide.
//
// Keys: J and K move, Enter opens, Space previews, X selects.

import { Button } from '@astryxdesign/core/Button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuDivider,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@astryxdesign/core/DropdownMenu'
import { useMediaQuery } from '@astryxdesign/core/hooks'
import { Icon } from '@astryxdesign/core/Icon'
import { List, ListItem } from '@astryxdesign/core/List'
import { Pagination } from '@astryxdesign/core/Pagination'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import {
  type ColumnWidth,
  pixel,
  proportional,
  Table,
  type TableColumn,
  type TablePlugin,
  useTableSelection,
  useTableSortable,
} from '@astryxdesign/core/Table'
import {
  type Dispatch,
  type MouseEvent,
  type ReactNode,
  type SetStateAction,
  useMemo,
  useRef,
} from 'react'
import type { Problem } from '../lib/errors.js'
import { usePref } from '../lib/prefs.js'
import { useShortcut } from '../lib/shortcuts.js'
import { EmptyState, ErrorState, useSlow } from './page.js'
import css from './table.module.css'

export { pixel, proportional }

/** Below this width a page is a phone page: tables are lists and panels are sheets. */
export const usePhone = (): boolean => useMediaQuery('(width < 768px)')

export interface DataColumn<T> {
  readonly key: string
  /** The heading, also the name in the column menu. */
  readonly label: string
  readonly cell: (row: T) => ReactNode
  readonly width: ColumnWidth
  readonly align?: 'start' | 'end'
  /** The name of this order on the server; absent where it cannot sort by it. */
  readonly sort?: string
  /** Off until somebody chooses it. */
  readonly hidden?: boolean
  /** Always there. */
  readonly locked?: boolean
}

export interface TableSettings {
  readonly shown: readonly string[]
  readonly toggle: (key: string, on: boolean) => void
  readonly reset: () => void
  readonly density: 'compact' | 'balanced'
  readonly setDensity: (density: 'compact' | 'balanced') => void
}

/** Which columns show and how dense the rows are: a choice that this device keeps. */
export function useTableSettings<T>(id: string, columns: readonly DataColumn<T>[]): TableSettings {
  const [changed, setChanged] = usePref<Readonly<Record<string, boolean>>>(`${id}.columns`, NONE)
  const [density, setDensity] = usePref<'compact' | 'balanced'>('density', 'compact')
  const shown = columns
    .filter((column) => column.locked === true || (changed[column.key] ?? column.hidden !== true))
    .map((column) => column.key)
  return {
    shown,
    toggle: (key, on) => setChanged({ ...changed, [key]: on }),
    reset: () => setChanged(NONE),
    density,
    setDensity,
  }
}
const NONE: Readonly<Record<string, boolean>> = {}

/** The menu that changes the settings of a table. */
export function TableOptions<T>(props: {
  readonly settings: TableSettings
  readonly columns: readonly DataColumn<T>[]
}): ReactNode {
  const { settings, columns } = props
  return (
    <DropdownMenu
      button={{
        label: 'Columns',
        size: 'sm',
        variant: 'ghost',
        icon: <Icon icon="viewColumns" size="sm" />,
      }}
      hasChevron={false}
      alignment="end"
      menuWidth={220}
    >
      {columns
        .filter((column) => column.locked !== true)
        .map((column) => (
          <DropdownMenuCheckboxItem
            key={column.key}
            label={column.label}
            value={settings.shown.includes(column.key)}
            onChange={(on) => settings.toggle(column.key, on)}
          />
        ))}
      <DropdownMenuDivider />
      <DropdownMenuRadioGroup
        label="Row height"
        value={settings.density}
        onChange={(value) => settings.setDensity(value === 'balanced' ? 'balanced' : 'compact')}
        hasCloseOnSelect={false}
      >
        <DropdownMenuRadioItem value="compact" label="Compact rows" />
        <DropdownMenuRadioItem value="balanced" label="Comfortable rows" />
      </DropdownMenuRadioGroup>
      <DropdownMenuDivider />
      <DropdownMenuItem label="Reset columns" onClick={settings.reset} />
    </DropdownMenu>
  )
}

export interface DataTableProps<T extends object> {
  /** What the rows are, for a screen reader: "Requests". */
  readonly label: string
  readonly rows: readonly T[] | undefined
  readonly rowKey: (row: T) => string
  /** How a row is called where it is chosen: "REQ-1042". */
  readonly rowLabel: (row: T) => string
  readonly columns: readonly DataColumn<T>[]
  readonly settings: TableSettings
  /** The page of one row, for Enter and for the list on a phone. */
  readonly href: (row: T) => string
  /** A read is on its way behind the rows that show. */
  readonly fetching?: boolean
  readonly problem?: Problem | undefined
  readonly onRetry?: () => void
  /** What an empty list says: an `EmptyState`. */
  readonly empty: ReactNode
  readonly sort?: { readonly key: string; readonly descending?: boolean }
  readonly onSort?: (key: string, descending: boolean) => void
  readonly selected?: ReadonlySet<string>
  readonly onSelect?: Dispatch<SetStateAction<Set<string>>>
  /** The row whose preview is open, and how to open one. */
  readonly previewed?: string | undefined
  readonly onPreview?: (row: T | undefined) => void
  readonly page: number
  readonly size: number
  readonly total: number | undefined
  readonly sizes?: readonly number[]
  readonly onPage: (page: number) => void
  readonly onSize?: (size: number) => void
  /** Two lines for a phone: what it is and the fact that decides, then the rest. */
  readonly phone: (row: T) => {
    readonly title: ReactNode
    readonly fact?: ReactNode
    readonly detail: ReactNode
  }
}

/** A click on a control inside a row is that control's, never the row's. */
const CONTROLS = 'a, button, input, label, select, textarea, [role=menu], [role=menuitem], dialog'

export function DataTable<T extends object>(props: DataTableProps<T>): ReactNode {
  const { rows, rowKey, settings, selected, onSelect, previewed, onPreview, sort, onSort } = props
  const phone = usePhone()
  const region = useRef<HTMLDivElement>(null)
  const waiting = useSlow(rows === undefined && props.problem === undefined)
  const data = useMemo(() => [...(rows ?? [])] as (T & Record<string, unknown>)[], [rows])

  const columns = useMemo<TableColumn<T & Record<string, unknown>>[]>(
    () =>
      props.columns
        .filter((column) => settings.shown.includes(column.key))
        .map((column) => ({
          key: column.key,
          header: column.label,
          width: column.width,
          align: column.align ?? 'start',
          ...(column.sort === undefined ? {} : { sortable: { sortKey: column.sort } }),
          renderCell: (row: T) => column.cell(row),
        })),
    [props.columns, settings.shown]
  )

  const sortable = useTableSortable<T & Record<string, unknown>>({
    sort:
      sort === undefined
        ? []
        : [{ sortKey: sort.key, direction: sort.descending === true ? 'descending' : 'ascending' }],
    allowUnsortedState: false,
    onSortChange: (next) => {
      const first = next[0]
      if (first !== undefined) onSort?.(first.sortKey, first.direction === 'descending')
    },
  })
  const keys = data.map(rowKey)
  const chosen = keys.filter((key) => selected?.has(key) === true).length
  const choose = (change: (next: Set<string>) => void): void =>
    onSelect?.((held) => {
      const next = new Set(held)
      change(next)
      return next
    })
  const selection = useTableSelection<T & Record<string, unknown>>({
    getIsItemSelected: (row) => selected?.has(rowKey(row)) === true,
    onSelectItem: ({ item, isSelected }) =>
      choose((next) => (isSelected ? next.add(rowKey(item)) : next.delete(rowKey(item)))),
    onSelectAll: ({ isAllSelected }) =>
      choose((next) => {
        for (const key of keys) isAllSelected ? next.add(key) : next.delete(key)
      }),
    getIsAllSelected: () => keys.length > 0 && chosen === keys.length,
    getIsIndeterminate: () => chosen > 0 && chosen < keys.length,
    getRowLabel: props.rowLabel,
  })
  const rowPlugin = useMemo<TablePlugin<T & Record<string, unknown>>>(
    () => ({
      transformBodyRow: (row, item) => ({
        ...row,
        htmlProps: {
          ...row.htmlProps,
          ...({
            'data-row': rowKey(item),
            'data-previewed': previewed === rowKey(item) ? '' : undefined,
          } as object),
          ...(onPreview === undefined
            ? {}
            : {
                onClick: (event: MouseEvent<HTMLTableRowElement>) => {
                  row.htmlProps.onClick?.(event)
                  if ((event.target as Element).closest(CONTROLS) !== null) return
                  if ((window.getSelection()?.toString() ?? '') !== '') return
                  onPreview(previewed === rowKey(item) ? undefined : item)
                },
              }),
        },
      }),
    }),
    [rowKey, previewed, onPreview]
  )

  // The keyboard moves the focus itself, from the link of one row to the next,
  // so Enter, the focus ring and a screen reader need nothing more.
  const links = (): HTMLElement[] =>
    [
      ...(region.current?.querySelectorAll<HTMLElement>('[data-row] a[href], li a[href]') ?? []),
    ].filter((link, index, all) => all.findIndex((l) => rowOf(l) === rowOf(link)) === index)
  const rowOf = (element: Element | null): Element | null =>
    element?.closest('[data-row], li') ?? null
  const current = (): number =>
    links().findIndex((link) => rowOf(link) === rowOf(document.activeElement))
  const move = (by: number): void => {
    const all = links()
    const from = current()
    const next = all[Math.min(all.length - 1, Math.max(0, from === -1 ? 0 : from + by))]
    next?.focus()
    if (previewed !== undefined && next !== undefined) {
      const row = data.find((entry) => rowKey(entry) === rowOf(next)?.getAttribute('data-row'))
      if (row !== undefined) onPreview?.(row)
    }
  }
  const atHand = (): T | undefined => data[current()]
  const group = 'List'
  const live = data.length > 0
  useShortcut({ keys: 'j', label: 'Next row', group }, () => move(1), { when: live })
  useShortcut({ keys: 'k', label: 'Previous row', group }, () => move(-1), { when: live })
  useShortcut(
    { keys: ' ', label: 'Preview the row', group },
    () => {
      const row = atHand()
      if (row !== undefined) onPreview?.(previewed === rowKey(row) ? undefined : row)
    },
    { when: live && onPreview !== undefined }
  )
  useShortcut(
    { keys: 'x', label: 'Select the row', group },
    () => {
      const row = atHand()
      if (row === undefined) return
      const key = rowKey(row)
      choose((next) => (next.has(key) ? next.delete(key) : next.add(key)))
    },
    { when: live && onSelect !== undefined }
  )

  if (props.problem !== undefined && rows === undefined) {
    return (
      <ErrorState
        problem={props.problem}
        what={props.label}
        {...(props.onRetry === undefined ? {} : { onRetry: props.onRetry })}
      />
    )
  }
  const body =
    rows === undefined ? (
      waiting ? (
        <RowsSkeleton phone={phone} />
      ) : null
    ) : rows.length === 0 ? (
      props.empty
    ) : phone ? (
      <List
        hasDividers
        density="balanced"
        edge="padded"
        aria-label={props.label}
        className={css.phoneList}
      >
        {data.map((row) => {
          const { title, fact, detail } = props.phone(row)
          return (
            <ListItem
              key={rowKey(row)}
              href={props.href(row)}
              data-row={rowKey(row)}
              align="first-line"
              label={<span className={css.phoneTitle}>{title}</span>}
              description={<span className={css.phoneDetail}>{detail}</span>}
              endContent={fact}
            />
          )
        })}
      </List>
    ) : (
      <Table
        data={data}
        columns={columns}
        idKey={rowKey}
        density={settings.density}
        textOverflow="truncate"
        hasHover
        aria-label={props.label}
        rowIndexStart={(props.page - 1) * props.size + 1}
        {...(props.total === undefined ? {} : { rowCount: props.total })}
        plugins={{
          ...(onSort === undefined ? {} : { sortable }),
          ...(onSelect === undefined ? {} : { selection }),
          row: rowPlugin,
        }}
      />
    )
  return (
    <div className={css.root}>
      <div
        ref={region}
        className={css.region}
        data-density={settings.density}
        data-phone={phone ? '' : undefined}
        aria-busy={props.fetching === true || rows === undefined}
      >
        <div className={css.progress} data-on={props.fetching === true ? '' : undefined} />
        {body}
      </div>
      {rows === undefined || rows.length === 0 ? null : (
        <TableFooter {...props} total={props.total ?? rows.length} phone={phone} />
      )}
    </div>
  )
}

/** Which rows of how many, and the pages. */
function TableFooter(props: {
  readonly page: number
  readonly size: number
  readonly total: number
  readonly sizes?: readonly number[]
  readonly onPage: (page: number) => void
  readonly onSize?: (size: number) => void
  readonly phone: boolean
}): ReactNode {
  const { page, size, total } = props
  const from = (page - 1) * size + 1
  const last = Math.min(total, page * size)
  return (
    <footer className={css.footer}>
      <span className="tnum" data-count={total}>
        {`${from.toLocaleString()}–${last.toLocaleString()} of ${total.toLocaleString()}`}
      </span>
      {props.onSize === undefined || props.phone ? null : (
        <DropdownMenu
          button={{ label: `${size} rows`, size: 'sm', variant: 'ghost' }}
          placement="above"
          menuWidth={120}
        >
          <DropdownMenuRadioGroup
            label="Rows on a page"
            value={String(size)}
            onChange={(value) => props.onSize?.(Number(value))}
          >
            {(props.sizes ?? [25, 50, 100]).map((each) => (
              <DropdownMenuRadioItem key={each} value={String(each)} label={`${each} rows`} />
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenu>
      )}
      <span className={css.pages}>
        {total <= size ? null : (
          <Pagination
            page={page}
            pageSize={size}
            totalItems={total}
            onChange={props.onPage}
            size="sm"
            variant={props.phone ? 'none' : 'pages'}
          />
        )}
      </span>
    </footer>
  )
}

function RowsSkeleton({ phone }: { readonly phone: boolean }): ReactNode {
  return (
    <div className={css.skeleton} data-phone={phone ? '' : undefined} aria-hidden="true">
      {Array.from({ length: 12 }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a placeholder has no identity
        <div key={index} className={css.skeletonRow}>
          <Skeleton width={72} height={12} index={index} />
          <Skeleton width={`${[34, 26, 40, 30][index % 4]}%`} height={12} index={index} />
          {phone ? null : (
            <>
              <Skeleton width={120} height={12} index={index} />
              <Skeleton width={90} height={12} index={index} />
            </>
          )}
        </div>
      ))}
    </div>
  )
}

/** What replaces the filters while rows are chosen: how many, what to do with them, and out. */
export function SelectionBar(props: {
  readonly count: number
  readonly onClear: () => void
  readonly children: ReactNode
}): ReactNode {
  return (
    <div className={css.selection} role="toolbar" aria-label="Actions on the selected rows">
      <span className={css.selected} data-selected={props.count}>
        {`${props.count} selected`}
      </span>
      {props.children}
      <span className={css.pages}>
        <Button label="Clear selection" size="sm" variant="ghost" onClick={props.onClear} />
      </span>
    </div>
  )
}

/** Nothing matches the filters: the way back. */
export function NoResult(props: {
  readonly what: string
  readonly onClear: () => void
}): ReactNode {
  return (
    <EmptyState
      title={`No ${props.what} match these filters`}
      action={<Button label="Clear filters" onClick={props.onClear} />}
    />
  )
}
