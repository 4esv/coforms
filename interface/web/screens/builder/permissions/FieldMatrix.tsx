// What each step shows and lets people change: every field of the form against
// every step. One cell, or the chosen fields at one step at once.

import { Button } from '@astryxdesign/core/Button'
import { DropdownMenu, DropdownMenuItem } from '@astryxdesign/core/DropdownMenu'
import { Icon } from '@astryxdesign/core/Icon'
import { Selector } from '@astryxdesign/core/Selector'
import { Table, type TableColumn, useTableSelection } from '@astryxdesign/core/Table'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useMemo, useState } from 'react'
import { fieldName, stepName } from '../../../../app/builder/edits.js'
import type { BuilderStep } from '../../../../app/builder/model.js'
import { count } from '../../../lib/words.js'
import { EmptyState } from '../../../ui/page.js'
import { pixel, proportional, usePhone } from '../../../ui/table.js'
import { useBuilder } from '../state/builder.js'
import { placeOf } from '../state/places.js'
import {
  ACCESS,
  type Access,
  accessOf,
  type FieldRow,
  fieldRows,
  mayEditAt,
  setAccess,
} from './matrix.js'
import css from './permissions.module.css'

const labelOf = (access: Access): string =>
  ACCESS.find((entry) => entry.value === access)?.label ?? access

export function FieldMatrix({ switcher }: { readonly switcher: ReactNode }): ReactNode {
  const builder = useBuilder()
  const { model } = builder
  const phone = usePhone()
  const [q, setQ] = useState('')
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [step, setStep] = useState(model.steps[0]?.key ?? '')
  // One cell at a time is a real selector: a form of sixty fields has hundreds of cells.
  const [live, setLive] = useState<string | undefined>(undefined)
  const rows = useMemo(() => fieldRows(model), [model])
  const shown = rows.filter((row) =>
    `${fieldName(row.field)}\n${row.step}`.toLowerCase().includes(q.trim().toLowerCase())
  )
  const mayChange = builder.may.build
  const set = (stepKey: string, keys: readonly string[], access: Access): void =>
    builder.edit(placeOf(stepKey, keys.length === 1 ? keys[0] : undefined), (held) => {
      for (const key of keys) setAccess(held, stepKey, key, access)
    })
  const picked = shown.filter((row) => chosen.has(row.key)).map((row) => row.key)

  const search = (
    <TextInput
      type="search"
      label="Search a field"
      isLabelHidden
      placeholder="Search a field"
      size={phone ? 'md' : 'sm'}
      startIcon="search"
      hasClear
      value={q}
      onChange={setQ}
      width={phone ? '100%' : 220}
    />
  )
  const note = !mayChange
    ? 'Only a builder of the form can change this.'
    : picked.length > 0
      ? `${count(picked.length, 'field')} selected. Choose what a step does with ${picked.length === 1 ? 'it' : 'them'} in its heading.`
      : 'What a step shows counts when you publish.'
  const bar = (
    <div className={css.bar}>
      {switcher}
      <p role="status">{note}</p>
      <span className={css.end}>
        {picked.length === 0 ? null : (
          <Button
            label="Clear selection"
            size="sm"
            variant="ghost"
            onClick={() => setChosen(new Set())}
          />
        )}
        {search}
      </span>
    </div>
  )
  const nothing = (
    <EmptyState
      title={rows.length === 0 ? 'No fields' : 'No fields match'}
      {...(rows.length === 0
        ? { description: 'Add fields under Fields; each step can then show or hide them.' }
        : { action: <Button label="Clear search" onClick={() => setQ('')} /> })}
    />
  )

  if (phone) {
    const at = model.steps.find((entry) => entry.key === step) ?? model.steps[0]
    return (
      <div className={css.tab}>
        {bar}
        <div className={css.body}>
          <Selector
            label="Step"
            value={at?.key ?? ''}
            onChange={setStep}
            options={model.steps.map((entry) => ({ value: entry.key, label: stepName(entry) }))}
          />
          {at === undefined || shown.length === 0 ? (
            nothing
          ) : (
            <div className={css.fields}>
              {shown.map((row) => (
                <div key={row.key}>
                  <span>{fieldName(row.field)}</span>
                  <AccessSelector
                    row={row}
                    step={at}
                    mayChange={mayChange}
                    onChange={(access) => set(at.key, [row.key], access)}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }
  return (
    <div className={css.tab}>
      {bar}
      {shown.length === 0 ? (
        nothing
      ) : (
        <div className={css.matrix}>
          <Matrix
            rows={shown}
            steps={model.steps}
            chosen={chosen}
            onChoose={setChosen}
            mayChange={mayChange}
            live={live}
            onLive={setLive}
            picked={picked}
            onSet={set}
          />
        </div>
      )}
    </div>
  )
}

function AccessSelector(props: {
  readonly row: FieldRow
  readonly step: BuilderStep
  readonly mayChange: boolean
  readonly open?: boolean
  readonly onChange: (access: Access) => void
}): ReactNode {
  const { row, step } = props
  return (
    <Selector
      label={`${fieldName(row.field)} at ${stepName(step)}`}
      isLabelHidden
      size="sm"
      variant={props.open === true ? 'ghost' : 'input'}
      isDefaultOpen={props.open === true}
      isDisabled={!props.mayChange}
      value={accessOf(step, row.key)}
      onChange={(next) => props.onChange(next as Access)}
      options={ACCESS.map((entry) => ({
        ...entry,
        ...(entry.value === 'edit' && !mayEditAt(step)
          ? { disabled: true, description: 'Several people decide here' }
          : {}),
      }))}
    />
  )
}

type Row = FieldRow & Record<string, unknown>

function Matrix(props: {
  readonly rows: readonly FieldRow[]
  readonly steps: readonly BuilderStep[]
  readonly chosen: ReadonlySet<string>
  readonly onChoose: (next: ReadonlySet<string>) => void
  readonly mayChange: boolean
  readonly live: string | undefined
  readonly onLive: (cell: string | undefined) => void
  readonly picked: readonly string[]
  readonly onSet: (step: string, keys: readonly string[], access: Access) => void
}): ReactNode {
  const { rows, steps, chosen, onChoose, mayChange, live, picked } = props
  const data = rows as readonly Row[] as Row[]
  const many = rows.filter((row) => chosen.has(row.key)).length
  const selection = useTableSelection<Row>({
    getIsItemSelected: (row) => chosen.has(row.key),
    onSelectItem: ({ item, isSelected }) => {
      const next = new Set(chosen)
      isSelected ? next.add(item.key) : next.delete(item.key)
      onChoose(next)
    },
    onSelectAll: ({ isAllSelected }) =>
      onChoose(new Set(isAllSelected ? rows.map((row) => row.key) : [])),
    getIsAllSelected: () => rows.length > 0 && many === rows.length,
    getIsIndeterminate: () => many > 0 && many < rows.length,
    getRowLabel: (row) => fieldName(row.field),
  })
  const columns: TableColumn<Row>[] = [
    {
      key: 'field',
      header: 'Field',
      width: proportional(1, { minWidth: 230 }),
      renderCell: (row) => (
        <span className={css.name} data-field-check={row.key}>
          <span className="truncate" title={fieldName(row.field)}>
            {fieldName(row.field)}
          </span>
        </span>
      ),
    },
    ...steps.map(
      (step): TableColumn<Row> => ({
        key: `at ${step.key}`,
        header: (
          <StepHead
            step={step}
            picked={picked}
            all={rows.map((row) => row.key)}
            mayChange={mayChange}
            onSet={props.onSet}
          />
        ),
        width: pixel(178),
        renderCell: (row) => {
          const access = accessOf(step, row.key)
          const cell = `${step.key} ${row.key}`
          return (
            <span
              className={css.cell}
              data-access={access}
              data-cell={cell}
              data-live={live === cell ? '' : undefined}
            >
              {!mayChange ? (
                labelOf(access)
              ) : live === cell ? (
                <AccessSelector
                  row={row}
                  step={step}
                  mayChange
                  open
                  onChange={(next) => {
                    props.onSet(step.key, [row.key], next)
                    props.onLive(undefined)
                    // The button of the cell comes back, and the focus with it.
                    requestAnimationFrame(() =>
                      document
                        .querySelector<HTMLElement>(`[data-cell="${CSS.escape(cell)}"] button`)
                        ?.focus()
                    )
                  }}
                />
              ) : (
                <Button
                  label={`${fieldName(row.field)} at ${stepName(step)}: ${labelOf(access)}`}
                  size="sm"
                  variant="ghost"
                  endContent={<Icon icon="chevronDown" size="xsm" />}
                  onClick={() => props.onLive(cell)}
                >
                  {labelOf(access)}
                </Button>
              )}
            </span>
          )
        },
      })
    ),
  ]
  return (
    <Table
      data={data}
      columns={columns}
      idKey={(row) => row.key}
      density="compact"
      textOverflow="truncate"
      hasHover
      aria-label="What each step shows"
      {...(mayChange ? { plugins: { selection } } : {})}
    />
  )
}

/** The name of a step, and what to do there with the chosen fields, or with all of them. */
function StepHead(props: {
  readonly step: BuilderStep
  readonly picked: readonly string[]
  readonly all: readonly string[]
  readonly mayChange: boolean
  readonly onSet: (step: string, keys: readonly string[], access: Access) => void
}): ReactNode {
  const { step, picked, all } = props
  const name = stepName(step)
  if (!props.mayChange) return name
  const keys = picked.length === 0 ? all : picked
  const which = picked.length === 0 ? 'all fields' : count(picked.length, 'field')
  return (
    <span className={css.stepHead} title={name} data-step-head={step.key}>
      <DropdownMenu
        button={{ label: name, size: 'sm', variant: 'ghost' }}
        menuWidth={220}
        alignment="start"
      >
        {ACCESS.map((entry) => (
          <DropdownMenuItem
            key={entry.value}
            label={
              entry.value === 'hidden'
                ? `Hide ${which}`
                : entry.value === 'view'
                  ? `Show ${which}, read-only`
                  : `Let people change ${which}`
            }
            isDisabled={entry.value === 'edit' && !mayEditAt(step)}
            onClick={() => props.onSet(step.key, keys, entry.value)}
          />
        ))}
      </DropdownMenu>
    </span>
  )
}
