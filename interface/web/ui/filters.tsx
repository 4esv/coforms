// The views and the filters above a table. Both write the address and nothing
// else, so a link opens the same list and Back takes a filter off again.

import { Button } from '@astryxdesign/core/Button'
import { DateRangeInput } from '@astryxdesign/core/DateRangeInput'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { MultiSelector } from '@astryxdesign/core/MultiSelector'
import { Popover } from '@astryxdesign/core/Popover'
import { Selector } from '@astryxdesign/core/Selector'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useShortcut } from '../lib/shortcuts.js'
import { ActionDialog } from './dialogs.js'
import css from './filters.module.css'
import { FilterIcon } from './icons.js'
import { usePhone } from './phone.js'

export interface ViewTab {
  readonly key: string
  readonly label: string
  readonly count?: number | undefined
}

/** The parts of a page, or the views of a list, as tabs with their counts. */
export function ViewTabs(props: {
  readonly label: string
  readonly views: readonly ViewTab[]
  readonly value: string
  readonly onChange: (key: string) => void
  /** Many views of one list: a phone has one selector for them, beside the filters. */
  readonly many?: boolean
  /** After the last tab: what saves or changes a view. */
  readonly end?: ReactNode
}): ReactNode {
  const phone = usePhone()
  if (phone && props.many === true) {
    return (
      <div>
        <Selector
          label={props.label}
          isLabelHidden
          value={props.value}
          onChange={(value) => value !== null && props.onChange(value)}
          options={props.views.map((view) => ({
            value: view.key,
            label: view.count === undefined ? view.label : `${view.label} (${view.count})`,
          }))}
        />
      </div>
    )
  }
  return (
    <div className={css.views}>
      <TabList value={props.value} onChange={props.onChange} aria-label={props.label} size="sm">
        {props.views.map((view) => (
          <Tab
            key={view.key}
            value={view.key}
            label={view.label}
            endContent={
              view.count === undefined ? null : (
                <span className={css.count} data-view-count={view.key}>
                  {view.count.toLocaleString()}
                </span>
              )
            }
          />
        ))}
      </TabList>
      {props.end === undefined || props.end === null ? null : (
        <span className={css.viewsEnd}>{props.end}</span>
      )}
    </div>
  )
}

/** Several values of one filter, as the address holds them. */
const listOf = (value: string): string[] => value.split(',').filter((part) => part !== '')

/** One filter with a list of choices. An empty value means any. */
export interface ChoiceFilter {
  readonly key: string
  readonly label: string
  readonly value: string
  readonly options: readonly { readonly value: string; readonly label: string }[]
  /** Absent while it makes no sense, as a step without a form. */
  readonly shown?: boolean
  /** Several choices at once; the value holds them with commas between. */
  readonly many?: boolean
  /** Behind "More filters" as long as it is not set. */
  readonly more?: boolean
  /** Also a range of days that the person picks: the value is `2026-12-01..2026-12-12`. */
  readonly days?: boolean
}

const RANGE = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/
const CUSTOM = 'custom'

/** A range of days in words: "Dec 1 – Dec 12". */
export function rangeWords(value: string, locale?: string): string | undefined {
  const range = RANGE.exec(value)
  if (range === null) return undefined
  const day = (text = ''): string =>
    new Date(`${text}T12:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric' })
  return range[1] === range[2] ? day(range[1]) : `${day(range[1])} – ${day(range[2])}`
}

/** What narrows a list, in words: "“workstations” · Status: Open, Rejected". A phone has no room for the chips. */
export function narrowedWords(text: string, filters: readonly ChoiceFilter[]): string {
  const said = filters.flatMap((filter) => {
    if (filter.shown === false || filter.value === '') return []
    const words = (filter.many === true ? listOf(filter.value) : [filter.value]).map(
      (value) =>
        filter.options.find((option) => option.value === value)?.label ??
        rangeWords(value) ??
        `${value} (removed)`
    )
    return [`${filter.label}: ${words.join(', ')}`]
  })
  return [...(text === '' ? [] : [`“${text}”`]), ...said].join(' · ')
}

/** One filter: a chip that says its value, or a field with its label in a sheet. */
function FilterControl(props: {
  readonly filter: ChoiceFilter
  readonly look: 'chip' | 'field'
  readonly onChange: (value: string) => void
}): ReactNode {
  const { filter, look, onChange } = props
  const [picking, setPicking] = useState(false)
  const chip = look === 'chip'
  const shared = {
    label: filter.label,
    isLabelHidden: chip,
    size: chip ? ('sm' as const) : ('md' as const),
    ...(chip ? { variant: 'secondary' as const } : {}),
    placeholder: chip ? filter.label : 'Any',
    hasSearch: filter.options.length > 8,
    hasClear: true as const,
    'data-filter': filter.key,
    'data-set': filter.value === '' ? undefined : '',
  }
  if (filter.many === true) {
    return (
      <MultiSelector
        {...shared}
        value={listOf(filter.value)}
        onChange={(values: string[]) => onChange(values.join(','))}
        triggerDisplay="labels"
        formatValue={(items) => {
          const words =
            items.length > 2 ? `${items.length}` : items.map((item) => item.label).join(', ')
          return chip ? `${filter.label}: ${words}` : words
        }}
        options={filter.options.map((option) => ({ ...option }))}
      />
    )
  }
  const picked = filter.days === true ? rangeWords(filter.value) : undefined
  const known = filter.options.some((option) => option.value === filter.value)
  const options = [
    ...filter.options.map((option) => ({ ...option })),
    ...(picked === undefined ? [] : [{ value: filter.value, label: picked }]),
    // A link can name what is not there any more; the chip says so and can go.
    ...(filter.value === '' || known || picked !== undefined
      ? []
      : [{ value: filter.value, label: `${filter.value} (removed)` }]),
    ...(filter.days === true ? [{ value: CUSTOM, label: 'Choose days' }] : []),
  ]
  return (
    <>
      <Selector
        {...shared}
        value={filter.value === '' ? null : filter.value}
        onChange={(value: string | null) =>
          value === CUSTOM ? setPicking(true) : onChange(value ?? '')
        }
        options={options}
        {...(chip
          ? {
              renderValue: (option: { readonly label?: ReactNode }) => (
                <span className="truncate">{`${filter.label}: ${String(option.label ?? '')}`}</span>
              ),
            }
          : {})}
      />
      {picking ? (
        <DaysDialog
          title={filter.label}
          value={filter.value}
          onClose={() => setPicking(false)}
          onChange={onChange}
        />
      ) : null}
    </>
  )
}

function DaysDialog(props: {
  readonly title: string
  readonly value: string
  readonly onClose: () => void
  readonly onChange: (value: string) => void
}): ReactNode {
  type Days = Parameters<typeof DateRangeInput>[0]['value']
  const held = RANGE.exec(props.value)
  const [days, setDays] = useState<Days>(
    held === null ? null : ({ start: held[1], end: held[2] } as Days)
  )
  return (
    <ActionDialog
      open
      title={props.title}
      onClose={props.onClose}
      action={{
        label: 'Show these days',
        disabled: days === null,
        onAction: () => {
          if (days !== null) props.onChange(`${days.start}..${days.end}`)
        },
      }}
    >
      <DateRangeInput label="First and last day" value={days} onChange={setDays} width="100%" />
    </ActionDialog>
  )
}

/**
 * The filter row: a search in the page, the filters and, at the end, what
 * changes the table. On a phone the filters are one sheet.
 */
export function FilterBar(props: {
  readonly search: {
    /** "Filter requests": the search of the product stands above it and finds everything. */
    readonly label: string
    /** What it looks at: "number, subject or person". */
    readonly by?: string
    readonly value: string
    readonly onChange: (text: string) => void
  }
  readonly filters: readonly ChoiceFilter[]
  readonly onFilter: (key: string, value: string) => void
  readonly onClear: () => void
  readonly end?: ReactNode
  /** A filter that is no list of choices: it stands after the others. */
  readonly extra?: ReactNode
  /** Whether that one is set. */
  readonly extraSet?: boolean
  /** How many rows the filters leave, for the button of the sheet: "Show 9 requests". */
  readonly showing?: string | undefined
  /** On a phone, in the place of the text field: the views. The text is then a filter in the sheet. */
  readonly lead?: ReactNode
  /** On a phone, after the filters. */
  readonly phoneEnd?: ReactNode
}): ReactNode {
  const { filters } = props
  const phone = usePhone()
  const [width, measure] = useRoom()
  const [open, setOpen] = useState(false)
  const [more, setMore] = useState(false)
  const possible = filters.filter((filter) => filter.shown !== false)
  const set =
    possible.filter((filter) => filter.value !== '').length + (props.extraSet === true ? 1 : 0)
  const control = (filter: ChoiceFilter, look: 'chip' | 'field'): ReactNode => (
    <FilterControl
      key={filter.key}
      filter={filter}
      look={look}
      onChange={(value) => props.onFilter(filter.key, value)}
    />
  )
  useShortcut(
    { keys: 'f', label: 'Filters', group: 'List' },
    () => {
      if (phone) setOpen(true)
      else bar.current?.querySelector<HTMLElement>('[data-filter]')?.click()
    },
    { when: possible.length > 0 }
  )
  const bar = useRef<HTMLElement>(null)
  if (phone) {
    const text = <TextFilter {...props.search} size="md" />
    const inSheet = props.lead !== undefined
    const all = set + (inSheet && props.search.value !== '' ? 1 : 0)
    const label = all === 0 ? 'Filters' : `Filters (${all})`
    const words = narrowedWords(inSheet ? props.search.value : '', possible)
    return (
      <search ref={bar} className={css.phone}>
        <div className={css.bar}>
          {inSheet ? (
            <div className={css.lead}>{props.lead}</div>
          ) : (
            <div className={css.search}>{text}</div>
          )}
          {possible.length === 0 && props.extra === undefined ? null : props.lead === undefined ? (
            <Button
              label={label}
              icon={<Icon icon={FilterIcon} size="sm" />}
              onClick={() => setOpen(true)}
              data-filters=""
            />
          ) : (
            <span className={css.iconWithCount}>
              <IconButton
                label={label}
                variant="secondary"
                icon={<Icon icon={FilterIcon} size="sm" />}
                onClick={() => setOpen(true)}
                data-filters=""
              />
              {all === 0 ? null : <span className={css.set}>{all}</span>}
            </span>
          )}
          {props.phoneEnd}
        </div>
        {words === '' ? null : (
          <p className={css.narrowed} data-narrowed="">
            <span>{words}</span>
            <Button label="Clear" size="sm" variant="ghost" onClick={props.onClear} />
          </p>
        )}
        <ActionDialog
          open={open}
          title="Filters"
          onClose={() => setOpen(false)}
          action={{ label: props.showing ?? 'Show', onAction: () => setOpen(false) }}
          cancelLabel="Clear"
          onCancel={props.onClear}
        >
          {inSheet ? text : null}
          {possible.map((filter) => control(filter, 'field'))}
          {props.extra}
        </ActionDialog>
      </search>
    )
  }
  // One line always: what is set comes first, and what does not fit is behind "More filters".
  const on = possible.filter((filter) => filter.value !== '')
  const off = possible.filter((filter) => filter.value === '')
  let room = width - on.reduce((sum, filter) => sum + chipWidth(filter), 0)
  // Where the ones that are set need the line, the button for the rest is its icon.
  const tight = room < 0
  const beside = off.filter((filter) => {
    if (filter.more === true) return false
    room -= chipWidth(filter)
    return room >= 0
  })
  const behind = off.filter((filter) => !beside.includes(filter))
  return (
    <search ref={bar} className={css.bar}>
      <div ref={measure} className={css.chips} data-tight={tight ? '' : undefined}>
        <div className={css.search}>
          <TextFilter {...props.search} size="sm" />
        </div>
        {[...on, ...beside].map((filter) => control(filter, 'chip'))}
        {props.extra}
        {behind.length === 0 ? null : (
          <Popover
            label="More filters"
            isOpen={more}
            onOpenChange={setMore}
            width={300}
            padding={4}
            content={
              <div className={css.more}>{behind.map((filter) => control(filter, 'field'))}</div>
            }
          >
            <Button
              label="More filters"
              size="sm"
              variant="secondary"
              data-more-filters=""
              {...(tight ? { isIconOnly: true, icon: <Icon icon={FilterIcon} size="sm" /> } : {})}
            />
          </Popover>
        )}
        {set === 0 && props.search.value === '' ? null : (
          <Button label="Clear" size="sm" variant="ghost" onClick={props.onClear} />
        )}
      </div>
      <span className={css.end}>{props.end}</span>
    </search>
  )
}

/** What the text, "More filters" and "Clear" take of the line. */
const FIXED = 248 + 104 + 66
/** About how wide a chip is, from its words. */
function chipWidth(filter: ChoiceFilter): number {
  if (filter.value === '') return Math.ceil(filter.label.length * 7.2) + 56
  const words = filter.many
    ? listOf(filter.value)
        .map((value) => filter.options.find((option) => option.value === value)?.label ?? value)
        .join(', ')
    : (filter.options.find((option) => option.value === filter.value)?.label ?? filter.value)
  return Math.min(268, Math.ceil((filter.label.length + 2 + words.length) * 7.2) + 82)
}

/** The room for chips, as the window changes. */
function useRoom(): readonly [number, (element: HTMLElement | null) => void] {
  const [room, setRoom] = useState(() => Math.max(0, window.innerWidth - 400 - FIXED))
  const observer = useRef<ResizeObserver | undefined>(undefined)
  const measure = useRef((element: HTMLElement | null): void => {
    observer.current?.disconnect()
    if (element === null) return
    const read = (): void => setRoom(element.clientWidth - FIXED)
    read()
    observer.current = new ResizeObserver(read)
    observer.current.observe(element)
  }).current
  return [room, measure]
}

/** Text that narrows the rows of this page. It writes the address after a pause. `/` goes to it. */
function TextFilter(props: {
  readonly size: 'sm' | 'md'
  readonly by?: string
  readonly label: string
  readonly value: string
  readonly onChange: (text: string) => void
}): ReactNode {
  const [text, setText] = useState(props.value)
  const input = useRef<HTMLInputElement>(null)
  const sent = useRef(props.value)
  useEffect(() => {
    if (props.value !== sent.current) {
      sent.current = props.value
      setText(props.value)
    }
  }, [props.value])
  const latest = useRef(props.onChange)
  latest.current = props.onChange
  useEffect(() => {
    if (text === sent.current) return
    const timer = setTimeout(() => {
      sent.current = text
      latest.current(text)
    }, 300)
    return () => clearTimeout(timer)
  }, [text])
  useShortcut({ keys: '/', label: 'Filter the list', group: 'List' }, () => input.current?.focus())
  return (
    <TextInput
      ref={input}
      type="search"
      label={props.by === undefined ? props.label : `${props.label} by ${props.by}`}
      isLabelHidden
      placeholder={props.label}
      size={props.size}
      startIcon={FilterIcon}
      hasClear
      value={text}
      onChange={setText}
      width="100%"
    />
  )
}
