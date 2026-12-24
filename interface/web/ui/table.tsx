// The table of records: Astryx Table with what every list of the product needs
// around it. Sorting and paging are the server's and the selection is the
// caller's. On a phone the same rows are a list with the facts that decide.
//
// Keys: J and K move, Enter opens, Space previews, X selects, Shift+X selects
// the rows from the last one that was selected.
//
// Widths: one column takes the room that the others leave. When the window is
// narrow, the columns with `leaves` go, the highest first, so the columns that
// decide never scroll out. A person can drag a column, and that width is kept.

import { Button } from '@astryxdesign/core/Button'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import {
  DropdownMenu,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@astryxdesign/core/DropdownMenu'
import { useMediaQuery } from '@astryxdesign/core/hooks'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { List, ListItem } from '@astryxdesign/core/List'
import { Pagination } from '@astryxdesign/core/Pagination'
import { Popover } from '@astryxdesign/core/Popover'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import {
  type ColumnWidth,
  pixel,
  proportional,
  Table,
  type TableColumn,
  type TablePlugin,
  useTableColumnResize,
  useTableSelection,
  useTableSortable,
  useTableStickyColumns,
} from '@astryxdesign/core/Table'
import {
  type Dispatch,
  type MouseEvent,
  type ReactNode,
  type SetStateAction,
  type SyntheticEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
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
  /** The room that the flexible column wants before another one leaves; its `minWidth` is the least. */
  readonly wants?: number
  readonly align?: 'start' | 'end'
  /** The name of this order on the server; absent where it cannot sort by it. */
  readonly sort?: string
  /** Off until somebody chooses it. */
  readonly hidden?: boolean
  /** Always there, and at the start: it stays when the rest scrolls sideways. */
  readonly locked?: boolean
  /**
   * How early the column leaves a window that is too narrow: 3 goes before 1.
   * Without it the column stays, as one that decides must.
   */
  readonly leaves?: number
}

export type Density = 'compact' | 'balanced'

export interface TableSettings {
  /** The columns that show, in their order. */
  readonly shown: readonly string[]
  /** Every column in its order, for the menu. */
  readonly order: readonly string[]
  readonly toggle: (key: string, on: boolean) => void
  /** Move a column one place to the start (-1) or to the end (1). */
  readonly move: (key: string, by: -1 | 1) => void
  readonly reset: () => void
  readonly density: Density
  readonly setDensity: (density: Density) => void
  /** The widths that a person dragged, in pixels. */
  readonly widths: Readonly<Record<string, number>>
  readonly setWidths: (widths: Readonly<Record<string, number>>) => void
  /** The columns that a person turned on: they stay in a narrow window. */
  readonly kept: ReadonlySet<string>
  /** The columns that left because the window is narrow; the table writes it. */
  readonly tight: readonly string[]
  readonly setTight: (keys: readonly string[]) => void
  /** Whether the columns or the row height differ from what the screen gave. */
  readonly changed: boolean
}

interface TableChoices {
  readonly on?: Readonly<Record<string, boolean>>
  readonly order?: readonly string[]
  readonly widths?: Readonly<Record<string, number>>
  readonly density?: Density
}
const NO_CHOICE: TableChoices = {}

/**
 * Which columns show, their order and widths, and how dense the rows are: a
 * choice that this device keeps. `density` is what a saved view asks for; then
 * a change belongs to that view and not to every table.
 */
export function useTableSettings<T>(
  id: string,
  columns: readonly DataColumn<T>[],
  options: { readonly density?: Density | undefined } = {}
): TableSettings {
  const [chosen, setChosen] = usePref<TableChoices>(`${id}.table`, NO_CHOICE)
  const [everywhere, setEverywhere] = usePref<Density>('density', 'compact')
  const [tight, setTight] = useState<readonly string[]>([])
  const { on = {}, order: moved = [], widths = {} } = chosen
  const order = useMemo(() => {
    const keys = columns.map((column) => column.key)
    const held = moved.filter((key) => keys.includes(key))
    // A column that is newer than the choice stands behind the one before it.
    for (const [index, key] of keys.entries()) {
      if (held.includes(key)) continue
      const before = keys[index - 1]
      held.splice(before === undefined ? 0 : held.indexOf(before) + 1, 0, key)
    }
    return held
  }, [columns, moved])
  const shown = useMemo(
    () =>
      order.filter((key) => {
        const column = columns.find((entry) => entry.key === key)
        return column?.locked === true || (on[key] ?? column?.hidden !== true)
      }),
    [order, columns, on]
  )
  const kept = useMemo(() => new Set(Object.keys(on).filter((key) => on[key] === true)), [on])
  const own = options.density !== undefined
  return {
    shown,
    order,
    kept,
    widths,
    tight,
    setTight,
    toggle: (key, next) => setChosen({ ...chosen, on: { ...on, [key]: next } }),
    move: (key, by) => {
      const next = [...order]
      const at = next.indexOf(key)
      const other = next[at + by]
      if (at === -1 || other === undefined) return
      next[at] = other
      next[at + by] = key
      setChosen({ ...chosen, order: next })
    },
    reset: () => setChosen(NO_CHOICE),
    density: (own ? chosen.density : undefined) ?? options.density ?? everywhere,
    setDensity: (density) => (own ? setChosen({ ...chosen, density }) : setEverywhere(density)),
    setWidths: (next) => setChosen({ ...chosen, widths: next }),
    changed:
      Object.keys(on).length > 0 ||
      moved.length > 0 ||
      (own && chosen.density !== undefined && chosen.density !== options.density),
  }
}

/** The panel that changes the settings of a table: what shows, in which order, how dense. */
export function TableOptions<T>(props: {
  readonly settings: TableSettings
  readonly columns: readonly DataColumn<T>[]
}): ReactNode {
  const { settings, columns } = props
  const entries = settings.order.flatMap(
    (key) => columns.find((column) => column.key === key && column.locked !== true) ?? []
  )
  return (
    <Popover
      label="Columns"
      alignment="end"
      padding={0}
      width={300}
      content={
        <div className={css.options}>
          <ul className={css.optionList}>
            {entries.map((column, index) => (
              <li key={column.key} className={css.option}>
                <CheckboxInput
                  size="sm"
                  label={column.label}
                  value={settings.shown.includes(column.key)}
                  onChange={(on) => settings.toggle(column.key, on)}
                />
                {settings.tight.includes(column.key) ? (
                  <span className={css.optionNote}>Hidden at this width</span>
                ) : null}
                <span className={css.optionMove}>
                  <IconButton
                    label={`Move ${column.label} up`}
                    size="sm"
                    variant="ghost"
                    icon={<Icon icon="arrowUp" size="xsm" />}
                    isDisabled={index === 0}
                    onClick={() => settings.move(column.key, -1)}
                  />
                  <IconButton
                    label={`Move ${column.label} down`}
                    size="sm"
                    variant="ghost"
                    icon={<Icon icon="arrowDown" size="xsm" />}
                    isDisabled={index === entries.length - 1}
                    onClick={() => settings.move(column.key, 1)}
                  />
                </span>
              </li>
            ))}
          </ul>
          <div className={css.optionEnd}>
            <SegmentedControl
              label="Row height"
              size="sm"
              layout="fill"
              value={settings.density}
              onChange={(value) =>
                settings.setDensity(value === 'balanced' ? 'balanced' : 'compact')
              }
            >
              <SegmentedControlItem value="compact" label="Compact" />
              <SegmentedControlItem value="balanced" label="Comfortable" />
            </SegmentedControl>
            <Button
              label="Reset to default"
              size="sm"
              variant="ghost"
              onClick={settings.reset}
              isDisabled={!settings.changed && Object.keys(settings.widths).length === 0}
            />
          </div>
        </div>
      }
    >
      <Button
        label="Columns"
        size="sm"
        variant="secondary"
        icon={<Icon icon="viewColumns" size="sm" />}
        data-columns=""
      />
    </Popover>
  )
}

/** What a heading needs to show whole, with its arrow; a question as a heading may still be cut. */
const headingWidth = (column: Pick<DataColumn<never>, 'label' | 'sort'>): number =>
  Math.min(232, Math.ceil(column.label.length * 6.6) + 16 + (column.sort === undefined ? 0 : 22))

const least = (column: DataColumn<never>, widths: Readonly<Record<string, number>>): number =>
  widths[column.key] ??
  (column.width.type === 'pixel'
    ? Math.max(column.width.value, headingWidth(column))
    : (column.wants ?? column.width.minWidth ?? 120))

/** The columns that leave a room of so many pixels, the least important first. */
export function columnsThatLeave(
  columns: readonly Pick<DataColumn<never>, 'key' | 'label' | 'width' | 'leaves' | 'wants'>[],
  room: number,
  widths: Readonly<Record<string, number>> = {},
  kept: ReadonlySet<string> = new Set()
): readonly string[] {
  const width = (column: (typeof columns)[number]): number =>
    least(column as DataColumn<never>, widths)
  let wanted = columns.reduce((sum, column) => sum + width(column), 0)
  const gone: string[] = []
  const candidates = columns
    .map((column, index) => ({ column, index }))
    .filter(({ column }) => column.leaves !== undefined && !kept.has(column.key))
    .sort((a, b) => (b.column.leaves ?? 0) - (a.column.leaves ?? 0) || b.index - a.index)
  for (const { column } of candidates) {
    if (wanted <= room) break
    gone.push(column.key)
    wanted -= width(column)
  }
  return gone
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
  /** On a phone: the rows are chosen by a tap instead of opened. */
  readonly selecting?: boolean
  /** What else a row can do: a `MoreMenu` at its end. */
  readonly menu?: (row: T) => ReactNode
  /** The row whose preview is open, and how to open one. */
  readonly previewed?: string | undefined
  readonly onPreview?: (row: T | undefined) => void
  readonly page: number
  readonly size: number
  readonly total: number | undefined
  readonly sizes?: readonly number[]
  readonly onPage: (page: number) => void
  readonly onSize?: (size: number) => void
  /** In the place of the range and the pages, for a list that grows at its end. */
  readonly footer?: ReactNode
  /** After the range: how old the rows are when they cannot be read again. */
  readonly note?: ReactNode
  /** Two lines for a phone: what it is and the fact that decides, then the rest. */
  readonly phone: (row: T) => {
    readonly title: ReactNode
    readonly fact?: ReactNode
    readonly detail: ReactNode
  }
}

/** A click on a control inside a row is that control's, never the row's. */
const CONTROLS =
  'a, button, input, label, select, textarea, [role=menu], [role=menuitem], [role=separator], dialog'
/** The checkbox begins where the title of the page does. */
const SELECT_WIDTH = 44
const MENU_WIDTH = 40
const NO_WIDTHS: Readonly<Record<string, number>> = {}
const LEAST_WIDTH = 64

/** How wide an element is, as it changes. */
function useWidth(): readonly [number, (element: HTMLElement | null) => void] {
  const [width, setWidth] = useState(() => Math.max(320, window.innerWidth - 240))
  const observer = useRef<ResizeObserver | undefined>(undefined)
  const measure = useRef((element: HTMLElement | null): void => {
    observer.current?.disconnect()
    if (element === null) return
    setWidth(element.clientWidth)
    observer.current = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.current.observe(element)
  }).current
  return [width, measure]
}

/** A text that its cell cuts shows whole at the pointer. */
function showWhole(event: SyntheticEvent): void {
  const cell = (event.target as Element).closest<HTMLElement>('.truncate, th, td')
  if (cell === null || cell.title !== '' || cell.closest('[data-row], thead') === null) return
  if (cell.scrollWidth > cell.clientWidth + 1) cell.title = cell.textContent ?? ''
}

export function DataTable<T extends object>(props: DataTableProps<T>): ReactNode {
  const { rows, rowKey, settings, selected, onSelect, previewed, onPreview, sort, onSort } = props
  const phone = usePhone()
  const region = useRef<HTMLDivElement>(null)
  const [width, measure] = useWidth()
  const waiting = useSlow(rows === undefined && props.problem === undefined)
  const data = useMemo(() => [...(rows ?? [])] as (T & Record<string, unknown>)[], [rows])

  const { shown, widths, kept, tight, setTight } = settings
  const wanted = useMemo(
    () => shown.flatMap((key) => props.columns.find((column) => column.key === key) ?? []),
    [props.columns, shown]
  )
  const room =
    width -
    (onSelect === undefined ? 0 : SELECT_WIDTH) -
    (props.menu === undefined ? 0 : MENU_WIDTH)
  // The column that orders the rows stays: without it nobody can read the order.
  const stays = useMemo(() => {
    const sorted = wanted.find((column) => column.sort !== undefined && column.sort === sort?.key)
    return sorted === undefined ? kept : new Set([...kept, sorted.key])
  }, [wanted, sort?.key, kept])
  const gone = columnsThatLeave(wanted, room, widths, stays).join(' ')
  useEffect(() => {
    if (tight.join(' ') !== gone) setTight(gone === '' ? [] : gone.split(' '))
  }, [gone, tight, setTight])
  const latestMenu = useRef(props.menu)
  latestMenu.current = props.menu
  const hasMenu = props.menu !== undefined
  const columns = useMemo<TableColumn<T & Record<string, unknown>>[]>(() => {
    const left = new Set(gone.split(' '))
    const shownColumns = wanted
      .filter((column) => !left.has(column.key))
      .map((column) => {
        const own = widths[column.key]
        return {
          key: column.key,
          header: column.label,
          width:
            column.width.type === 'pixel'
              ? pixel(own ?? least(column as DataColumn<never>, NO_WIDTHS))
              : column.width,
          align: column.align ?? ('start' as const),
          ...(column.sort === undefined ? {} : { sortable: { sortKey: column.sort } }),
          renderCell: (row: T) => column.cell(row),
        }
      })
    if (!hasMenu) return shownColumns
    return [
      ...shownColumns,
      {
        key: 'menu',
        header: <span className="sr-only">Actions</span>,
        width: pixel(MENU_WIDTH),
        align: 'end' as const,
        resizable: false,
        renderCell: (row: T) => (
          <span className={css.menu} data-row-menu="">
            {latestMenu.current?.(row)}
          </span>
        ),
      },
    ]
  }, [wanted, gone, widths, hasMenu])

  // The plugin writes every width into the cells when a drag ends. Only the
  // column that moved keeps one, so the rest still follow the window.
  const before = useRef<readonly { th: HTMLElement; key: string; style: string; width: number }[]>(
    []
  )
  const remember = (event: SyntheticEvent): void => {
    if ((event.target as Element).closest('[data-resize-handle]') === null) return
    before.current = [
      ...(region.current?.querySelectorAll<HTMLElement>('th[data-column-key]') ?? []),
    ].map((th) => ({
      th,
      key: th.dataset.columnKey ?? '',
      style: th.style.cssText,
      width: th.getBoundingClientRect().width,
    }))
  }
  const resize = useTableColumnResize<T & Record<string, unknown>>({
    columns: columns as unknown as TableColumn<Record<string, unknown>>[],
    minWidth: LEAST_WIDTH,
    onColumnResizeEnd: (updates) => {
      const next = { ...widths }
      for (const { th, key, style, width: old } of before.current) {
        th.style.cssText = style
        const now = updates[key]
        const column = wanted.find((entry) => entry.key === key)
        if (now === undefined || column?.width.type !== 'pixel') continue
        if (Math.abs(now - old) >= 1) next[key] = Math.round(now)
      }
      settings.setWidths(next)
    },
  })
  const pinned = useMemo(
    () => wanted.filter((column) => column.locked === true).map((column) => column.key),
    [wanted]
  )
  const sticky = useTableStickyColumns<T & Record<string, unknown>>({ startKeys: pinned })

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
  /** The row that was chosen last, and whether Shift is down: a range starts there. */
  const anchor = useRef<string | undefined>(undefined)
  const shift = useRef(false)
  const chooseRow = (key: string, on: boolean, range: boolean): void => {
    const [from, to] = [keys.indexOf(anchor.current ?? ''), keys.indexOf(key)]
    const over =
      range && from !== -1 ? keys.slice(Math.min(from, to), Math.max(from, to) + 1) : [key]
    anchor.current = key
    choose((next) => {
      for (const each of over) on ? next.add(each) : next.delete(each)
    })
  }
  const selection = useTableSelection<T & Record<string, unknown>>({
    getIsItemSelected: (row) => selected?.has(rowKey(row)) === true,
    onSelectItem: ({ item, isSelected }) => chooseRow(rowKey(item), isSelected, shift.current),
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
      // The whole heading sorts, not only its arrow.
      transformHeaderCell: (cell, column) =>
        column.sortable === undefined
          ? cell
          : {
              ...cell,
              htmlProps: {
                ...cell.htmlProps,
                onClick: (event: MouseEvent<HTMLTableCellElement>) => {
                  cell.htmlProps.onClick?.(event)
                  if ((event.target as Element).closest(CONTROLS) !== null) return
                  event.currentTarget.querySelector('button')?.click()
                },
              },
            },
      transformColumns: (all) =>
        all.map((column, index) =>
          index === 0 && onSelect !== undefined ? { ...column, width: pixel(SELECT_WIDTH) } : column
        ),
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
    [rowKey, previewed, onPreview, onSelect]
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
      if (row !== undefined) chooseRow(rowKey(row), selected?.has(rowKey(row)) !== true, false)
    },
    { when: live && onSelect !== undefined }
  )
  useShortcut(
    { keys: 'X', label: 'Select up to the row', group },
    () => {
      const row = atHand()
      if (row !== undefined) chooseRow(rowKey(row), true, true)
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
    ) : phone && rows.length === 0 ? (
      <div className={css.nothing}>{props.empty}</div>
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
          const on = selected?.has(rowKey(row)) === true
          return (
            <ListItem
              key={rowKey(row)}
              {...(props.selecting === true
                ? {
                    onClick: () => chooseRow(rowKey(row), !on, false),
                    'aria-pressed': on,
                    startContent: (
                      <span className={css.tick} aria-hidden="true" data-on={on ? '' : undefined}>
                        {on ? <Icon icon="check" size="sm" color="inherit" /> : null}
                      </span>
                    ),
                  }
                : { href: props.href(row) })}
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
        emptyState={<div className={css.nothing}>{props.empty}</div>}
        rowIndexStart={(props.page - 1) * props.size + 1}
        {...(props.total === undefined ? {} : { rowCount: props.total })}
        plugins={{
          ...(onSort === undefined ? {} : { sortable }),
          ...(onSelect === undefined ? {} : { selection }),
          row: rowPlugin,
          resize,
          sticky,
        }}
      />
    )
  return (
    <div className={css.root}>
      <div
        ref={(element) => {
          region.current = element
          measure(element)
        }}
        className={css.region}
        onPointerDownCapture={remember}
        onKeyDownCapture={remember}
        onClickCapture={(event) => {
          shift.current = event.shiftKey
        }}
        onPointerOver={showWhole}
        onFocusCapture={showWhole}
        data-density={settings.density}
        data-phone={phone ? '' : undefined}
        aria-busy={props.fetching === true || rows === undefined}
      >
        <div className={css.progress} data-on={props.fetching === true ? '' : undefined} />
        {body}
      </div>
      {rows === undefined || rows.length === 0 ? null : props.footer !== undefined ? (
        <footer className={css.footer}>{props.footer}</footer>
      ) : (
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
  readonly note?: ReactNode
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
      {props.note === undefined ? null : <span>{props.note}</span>}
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
  const phone = usePhone()
  return (
    <div className={css.selection} role="toolbar" aria-label="Actions on the selected rows">
      <span className={css.selected} data-selected={props.count}>
        {`${props.count} selected`}
      </span>
      {props.children}
      <span className={css.pages}>
        {phone ? (
          <IconButton
            label="Clear selection"
            variant="ghost"
            icon={<Icon icon="close" size="sm" />}
            onClick={props.onClear}
          />
        ) : (
          <Button label="Clear selection" size="sm" variant="ghost" onClick={props.onClear} />
        )}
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
