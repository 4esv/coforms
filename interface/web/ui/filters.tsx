// The views and the filters above a table. Both write the address and nothing
// else, so a link opens the same list and Back takes a filter off again.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Selector } from '@astryxdesign/core/Selector'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useShortcut } from '../lib/shortcuts.js'
import { ActionDialog } from './dialogs.js'
import css from './filters.module.css'
import { FilterIcon } from './icons.js'
import { usePhone } from './table.js'

export interface ViewTab {
  readonly key: string
  readonly label: string
  readonly count?: number | undefined
}

/** The views of a list as tabs, each with its count; on a phone one selector. */
export function ViewTabs(props: {
  readonly label: string
  readonly views: readonly ViewTab[]
  readonly value: string
  readonly onChange: (key: string) => void
  /** After the last tab: what saves or changes a view. */
  readonly end?: ReactNode
}): ReactNode {
  const phone = usePhone()
  if (phone) {
    return (
      <div className={css.viewPhone}>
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
      {props.end}
    </div>
  )
}

/** One filter with a list of choices. An empty value means any. */
export interface ChoiceFilter {
  readonly key: string
  readonly label: string
  readonly value: string
  readonly options: readonly { readonly value: string; readonly label: string }[]
  /** Absent while it makes no sense, as a step without a form. */
  readonly shown?: boolean
}

/**
 * The filter row: a search in the page, the filters and, at the end, what
 * changes the table. On a phone the filters are one sheet.
 */
export function FilterBar(props: {
  readonly search: {
    readonly label: string
    readonly value: string
    readonly onChange: (text: string) => void
  }
  readonly filters: readonly ChoiceFilter[]
  readonly onFilter: (key: string, value: string) => void
  readonly onClear: () => void
  readonly end?: ReactNode
}): ReactNode {
  const { filters } = props
  const phone = usePhone()
  const [open, setOpen] = useState(false)
  const set = filters.filter((filter) => filter.value !== '').length
  const choices = filters
    .filter((filter) => filter.shown !== false)
    .map((filter) => (
      <Selector
        key={filter.key}
        label={filter.label}
        isLabelHidden={!phone}
        size={phone ? 'md' : 'sm'}
        {...(phone
          ? {}
          : { variant: filter.value === '' ? ('ghost' as const) : ('secondary' as const) })}
        value={filter.value === '' ? null : filter.value}
        placeholder={phone ? 'Any' : filter.label}
        hasClear
        hasSearch={filter.options.length > 8}
        onChange={(value: string | null) => props.onFilter(filter.key, value ?? '')}
        options={filter.options.map((option) => ({ ...option }))}
        data-filter={filter.key}
      />
    ))
  return (
    <search className={css.bar}>
      <div className={css.search}>
        <SearchField {...props.search} size={phone ? 'md' : 'sm'} />
      </div>
      {phone && choices.length === 0 ? null : phone ? (
        <>
          <Button
            label={set === 0 ? 'Filters' : `Filters (${set})`}
            icon={<Icon icon={FilterIcon} size="sm" />}
            onClick={() => setOpen(true)}
          />
          <ActionDialog
            open={open}
            title="Filters"
            onClose={() => setOpen(false)}
            action={{ label: 'Show', onAction: () => setOpen(false) }}
            cancelLabel="Clear"
            onCancel={props.onClear}
          >
            {choices}
          </ActionDialog>
        </>
      ) : (
        <>
          {choices}
          {set === 0 && props.search.value === '' ? null : (
            <Button label="Clear" size="sm" variant="ghost" onClick={props.onClear} />
          )}
          <span className={css.end}>{props.end}</span>
        </>
      )}
    </search>
  )
}

/** A search that writes the address after a pause, and at once on Enter. `/` goes to it. */
function SearchField(props: {
  readonly size: 'sm' | 'md'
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
  useShortcut({ keys: '/', label: 'Search in the page', group: 'List' }, () =>
    input.current?.focus()
  )
  return (
    <TextInput
      ref={input}
      type="search"
      label={props.label}
      isLabelHidden
      placeholder={props.size === 'md' ? 'Search' : props.label}
      size={props.size}
      startIcon="search"
      hasClear
      value={text}
      onChange={setText}
      width="100%"
    />
  )
}
