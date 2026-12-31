// The rows of a repeating section: a table to edit on a desktop, one block for
// each row on a phone. Enter goes down a column and makes the next row at the
// end, the way a spreadsheet does.

import { Button } from '@astryxdesign/core/Button'
import { Field as FieldShell } from '@astryxdesign/core/Field'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
} from '@astryxdesign/core/Table'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type KeyboardEvent, type ReactNode, useId, useRef } from 'react'
import type { FormField, JsonValue } from '../../../app/form.js'
import { amount, moneyValue } from '../../lib/words.js'
import { CopyIcon, PlusIcon, TrashIcon } from '../icons.js'
import { usePhone } from '../table.js'
import css from './form.module.css'
import {
  blankRow,
  columnsOf,
  filledRows,
  labelledColumns,
  type Row,
  type RowColumn,
  rowsOf,
  TEXT_COLUMN,
  totalsOf,
} from './rows.js'

export interface RowsFieldProps {
  readonly field: FormField
  readonly value: JsonValue | undefined
  readonly onChange: (value: JsonValue | undefined) => void
  readonly error?: string | undefined
  readonly onUnreadable?: ((is: boolean) => void) | undefined
  /** The section around it has the same title, so the label is for a screen reader only. */
  readonly titled?: boolean
  /** A field of the same part says the total of the rows. */
  readonly totalStated?: boolean
}

export function RowsField(props: RowsFieldProps): ReactNode {
  const { field, onChange, error } = props
  const phone = usePhone()
  const id = useId()
  const wrong = `${id}-wrong`
  const box = useRef<HTMLDivElement>(null)
  const unread = useRef(new Set<string>())
  const { title } = labelledColumns(field)
  const held = rowsOf(props.value)
  const columns = columnsOf(field, held)
  // The first row stands ready. It is an answer only when somebody types in it.
  const rows = held.length === 0 ? [blankRow(columns)] : held
  const totals = totalsOf(columns, rows)
  const money = (value: number): string => amount(value, field.currency)

  const write = (next: readonly Row[]): void =>
    onChange(
      next.length === 0 || (next.length === 1 && filledRows(next).length === 0)
        ? undefined
        : (next as unknown as JsonValue)
    )
  const focus = (row: number, column = 0): void => {
    requestAnimationFrame(() =>
      box.current?.querySelector<HTMLInputElement>(`[data-cell="${row}.${column}"] input`)?.focus()
    )
  }
  const change = (at: number, key: string, value: JsonValue): void =>
    write(rows.map((row, index) => (index === at ? { ...row, [key]: value } : row)))
  const add = (): void => {
    write([...rows, blankRow(columns)])
    focus(rows.length)
  }
  const copy = (at: number): void => {
    const row = rows[at]
    if (row === undefined) return
    write([...rows.slice(0, at + 1), { ...row }, ...rows.slice(at + 1)])
    focus(at + 1)
  }
  const remove = (at: number): void => {
    write(rows.filter((_, index) => index !== at))
    if (rows.length > 1) focus(Math.min(at, rows.length - 2))
  }
  const down = (event: KeyboardEvent, row: number, column: number): void => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    if (event.ctrlKey || event.metaKey) return
    event.preventDefault()
    // A number commits when the field loses the focus, so the focus moves first.
    ;(event.target as HTMLElement).blur()
    if (row + 1 < rows.length) focus(row + 1, column)
    else box.current?.querySelector<HTMLButtonElement>('[data-add-row]')?.focus()
  }

  const cell = (row: Row, at: number, column: RowColumn, place: number): ReactNode => {
    const name =
      column.key === TEXT_COLUMN
        ? `${title}, row ${at + 1}`
        : phone
          ? column.label
          : `${column.label}, row ${at + 1}`
    const shared = { label: name, isLabelHidden: !phone, size: phone ? 'md' : 'sm' } as const
    const value = row[column.key]
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: it hears Enter from the control inside
      <div
        data-cell={`${at}.${place}`}
        data-number={column.kind === 'text' ? undefined : ''}
        onKeyDown={(event) => down(event, at, place)}
      >
        {column.kind === 'text' ? (
          <TextInput
            {...shared}
            value={value === undefined || value === null ? '' : String(value)}
            hasClear={false}
            onChange={(next) => change(at, column.key, next)}
          />
        ) : (
          <NumberInput
            {...shared}
            isWheelEnabled={false}
            step={column.kind === 'money' ? 0.01 : 1}
            {...(column.kind === 'money' ? { formatValue: (n: number) => moneyValue(n) } : {})}
            value={typeof value === 'number' ? value : null}
            onEntryErrorChange={(wrong) => {
              const held = unread.current
              if (wrong === null) held.delete(`${at}.${place}`)
              else held.add(`${at}.${place}`)
              props.onUnreadable?.(held.size > 0)
            }}
            hasClear={false}
            onChange={(next: number | null) => change(at, column.key, next)}
          />
        )}
      </div>
    )
  }
  const actions = (at: number): ReactNode => (
    <>
      <IconButton
        label={`Duplicate row ${at + 1}`}
        tooltip="Duplicate"
        variant="ghost"
        size={phone ? 'md' : 'sm'}
        icon={<Icon icon={CopyIcon} size="sm" />}
        data-duplicate-row={field.key}
        onClick={() => copy(at)}
      />
      <IconButton
        label={`Remove row ${at + 1}`}
        tooltip="Remove"
        variant="ghost"
        size={phone ? 'md' : 'sm'}
        icon={<Icon icon={TrashIcon} size="sm" />}
        data-remove-row={field.key}
        onClick={() => remove(at)}
      />
    </>
  )

  return (
    <FieldShell
      label={title}
      inputID={id}
      isGroupLabel
      isLabelHidden={props.titled === true}
      isRequired={field.required}
      isOptional={!field.required}
      statusVariant="detached"
      {...(error === undefined
        ? {}
        : { status: { type: 'error' as const, message: error, messageID: wrong } })}
      data-error-for={error === undefined ? undefined : field.key}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: the shell draws the legend, so this is a group by role */}
      <div
        ref={box}
        id={id}
        role="group"
        aria-label={title}
        aria-describedby={error === undefined ? undefined : wrong}
        data-field={field.key}
      >
        {phone ? (
          <ol className={css.blocks}>
            {rows.map((row, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a row has no identity but its place
              <li key={at} className={css.block}>
                <div className={css.blockHead}>
                  <span>{`Row ${at + 1}`}</span>
                  {actions(at)}
                </div>
                {columns
                  .map((column, place) => ({ column, place }))
                  .filter(({ column }) => column.kind === 'text')
                  .map(({ column, place }) => (
                    <div key={column.key}>{cell(row, at, column, place)}</div>
                  ))}
                {columns.every((column) => column.kind === 'text') ? null : (
                  <div className={css.pair}>
                    {columns
                      .map((column, place) => ({ column, place }))
                      .filter(({ column }) => column.kind !== 'text')
                      .map(({ column, place }) => (
                        <div key={column.key}>{cell(row, at, column, place)}</div>
                      ))}
                  </div>
                )}
                {totals?.amounts === undefined ? null : (
                  <div className={css.total} style={{ justifyContent: 'space-between' }}>
                    <span>Amount</span>
                    <span className="tnum">{money(totals.amounts[at] ?? 0)}</span>
                  </div>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <div className={css.rows}>
            <Table density="compact" dividers="rows" verticalAlign="top">
              <TableHeader>
                <TableRow>
                  <TableHeaderCell style={{ inlineSize: 28 }}>
                    <span className="sr-only">Row</span>
                  </TableHeaderCell>
                  {columns.map((column) => (
                    <TableHeaderCell
                      key={column.key}
                      data-number={column.kind === 'text' ? undefined : ''}
                      style={
                        column.kind === 'text'
                          ? {}
                          : { inlineSize: column.kind === 'money' ? 124 : 84 }
                      }
                    >
                      {column.key === TEXT_COLUMN ? title : column.label}
                    </TableHeaderCell>
                  ))}
                  {totals?.amounts === undefined ? null : (
                    <TableHeaderCell data-number="" style={{ inlineSize: 100 }}>
                      Amount
                    </TableHeaderCell>
                  )}
                  <TableHeaderCell style={{ inlineSize: 68 }}>
                    <span className="sr-only">Actions</span>
                  </TableHeaderCell>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row, at) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a row has no identity but its place
                  <TableRow key={at}>
                    <TableCell>
                      <span className={`tnum ${css.place}`}>{at + 1}</span>
                    </TableCell>
                    {columns.map((column, place) => (
                      <TableCell key={column.key}>{cell(row, at, column, place)}</TableCell>
                    ))}
                    {totals?.amounts === undefined ? null : (
                      <TableCell>
                        <span className={`tnum ${css.amount}`}>
                          {money(totals.amounts[at] ?? 0)}
                        </span>
                      </TableCell>
                    )}
                    <TableCell>
                      <span className={css.rowActions}>{actions(at)}</span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <div className={css.rowsFoot}>
          <Button
            label="Add row"
            size={phone ? 'md' : 'sm'}
            icon={<Icon icon={PlusIcon} size="sm" />}
            data-add-row={field.key}
            onClick={add}
          />
          {totals === undefined || held.length === 0 || props.totalStated === true ? null : (
            <output className={css.total} data-rows-total={field.key}>
              <span>Total of the rows</span>
              <span className="tnum">{money(totals.total)}</span>
            </output>
          )}
        </div>
      </div>
    </FieldShell>
  )
}
