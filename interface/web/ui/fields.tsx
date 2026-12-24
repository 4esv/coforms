// The seventeen controls of a form (engine/definition.ts, FM-1), as one
// component. It is controlled: the caller holds the value, this draws it. What
// is required, editable or visible is what the read says, and a refusal of the
// engine stands at the field it names (FM-3, FM-4, A9).

import { Button } from '@astryxdesign/core/Button'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { DateInput } from '@astryxdesign/core/DateInput'
import { FileInput } from '@astryxdesign/core/FileInput'
import { FormLayout } from '@astryxdesign/core/FormLayout'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { MultiSelector } from '@astryxdesign/core/MultiSelector'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList'
import { Selector } from '@astryxdesign/core/Selector'
import { TextArea } from '@astryxdesign/core/TextArea'
import { TextInput } from '@astryxdesign/core/TextInput'
import type { ReactNode } from 'react'
import type { FormField, JsonValue } from '../../app/form.js'
import { usePeople } from '../lib/session.js'
import { humanize, moneyValue } from '../lib/words.js'
import { AnswerValue } from './answers.js'
import css from './fields.module.css'
import { PlusIcon, TrashIcon } from './icons.js'
import { SignatureField } from './signature.js'

export type { FormField, JsonValue }

/** How the edit of a field stands (I15): on this device, or with the server. */
export type SavedState = 'saved' | 'synced' | undefined

export interface FieldProps {
  readonly field: FormField
  readonly value: JsonValue | undefined
  readonly onChange: (value: JsonValue | undefined) => void
  /** What the engine said about this field. */
  readonly error?: string | undefined
  readonly saved?: SavedState
}

/** Fields under each other, with the space that a form has. */
export function Fields({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <FormLayout defaultOptionality="optional" defaultEntryErrorBehavior="blur-or-enter">
      {children}
    </FormLayout>
  )
}

const text = (value: JsonValue | undefined): string =>
  value === undefined || value === null ? '' : String(value)
/** An empty answer omits its key; the validator never accepts ''. */
const orNone = (value: string | null | undefined): string | undefined =>
  value === null || value === undefined || value === '' ? undefined : value

/** One field of a form. */
export function Field(props: FieldProps): ReactNode {
  const { field, saved } = props
  return (
    <div
      className={css.field}
      data-field-row={field.key}
      data-required={field.required ? 'true' : undefined}
    >
      <ControlOf {...props} />
      <span className="sr-only" role="status" data-sync={saved ?? ''} data-sync-for={field.key}>
        {saved === undefined ? '' : saved === 'saved' ? 'Saved on this device' : 'Saved'}
      </span>
    </div>
  )
}

function ControlOf({ field, value, onChange, error }: FieldProps): ReactNode {
  const { people } = usePeople()
  const label = field.label ?? humanize(field.key)
  // Every control of Astryx takes the same words for the same things.
  const shared = {
    label,
    isRequired: field.required,
    ...(error === undefined ? {} : { status: { type: 'error' as const, message: error } }),
    ...(error === undefined ? {} : { 'data-error-for': field.key }),
  }
  if (!field.editable && field.control !== 'signature' && field.control !== 'static') {
    return (
      <div className={css.readOnly}>
        <span className={css.label}>{label}</span>
        <AnswerValue control={field.control} value={value} />
      </div>
    )
  }
  switch (field.control) {
    case 'text':
      return (
        <TextInput
          {...shared}
          htmlName={field.key}
          value={text(value)}
          onChange={(next) => onChange(next)}
        />
      )
    case 'email':
      return (
        <TextInput
          {...shared}
          type="email"
          htmlName={field.key}
          autoComplete="email"
          value={text(value)}
          onChange={(next) => onChange(next)}
        />
      )
    case 'phone':
      return (
        <TextInput
          {...shared}
          type="tel"
          htmlName={field.key}
          autoComplete="tel"
          width={260}
          value={text(value)}
          onChange={(next) => onChange(next)}
        />
      )
    case 'long-text':
      return (
        <TextArea
          {...shared}
          rows={4}
          htmlName={field.key}
          value={text(value)}
          onChange={(next) => onChange(next)}
        />
      )
    case 'number':
      return (
        <NumberInput
          {...shared}
          htmlName={field.key}
          width={200}
          isWheelEnabled={false}
          value={typeof value === 'number' ? value : null}
          onChange={(next: number | null) => onChange(next ?? undefined)}
          hasClear
        />
      )
    case 'money':
      return (
        <NumberInput
          {...shared}
          htmlName={field.key}
          width={200}
          step={0.01}
          isWheelEnabled={false}
          placeholder="0.00"
          formatValue={(amount) => moneyValue(amount)}
          value={typeof value === 'number' ? value : null}
          onChange={(next: number | null) => onChange(next ?? undefined)}
          hasClear
        />
      )
    case 'date':
      return (
        <DateInput
          {...shared}
          width={240}
          hasClear={!field.required}
          {...(typeof value === 'string' && value !== ''
            ? { value: value as NonNullable<Parameters<typeof DateInput>[0]['value']> }
            : {})}
          onChange={(next) => onChange(orNone(next))}
        />
      )
    case 'select':
      return (
        <Selector
          {...shared}
          htmlName={field.key}
          placeholder="Choose"
          hasClear
          hasSearch={field.options.length > 10}
          options={[...field.options]}
          value={orNone(text(value)) ?? null}
          onChange={(next: string | null) => onChange(orNone(next))}
        />
      )
    case 'multi-select':
      return (
        <MultiSelector
          {...shared}
          htmlName={field.key}
          placeholder="Choose"
          triggerDisplay="labels"
          hasSearch={field.options.length > 10}
          options={[...field.options]}
          value={Array.isArray(value) ? value.map(String) : []}
          onChange={(next) => onChange(next)}
        />
      )
    case 'radio':
      return (
        <RadioList {...shared} value={text(value)} onChange={(next: string) => onChange(next)}>
          {field.options.map((option) => (
            <RadioListItem key={option} value={option} label={option} />
          ))}
        </RadioList>
      )
    case 'yes-no':
      return (
        <RadioList
          {...shared}
          orientation="horizontal"
          value={text(value)}
          onChange={(next: string) => onChange(next)}
        >
          <RadioListItem value="yes" label="Yes" />
          <RadioListItem value="no" label="No" />
        </RadioList>
      )
    case 'checkbox':
      return (
        <CheckboxInput
          {...shared}
          htmlName={field.key}
          value={value === true}
          onChange={(next) => onChange(next)}
        />
      )
    case 'user':
      return people.length === 0 ? (
        <TextInput
          {...shared}
          htmlName={field.key}
          value={text(value)}
          onChange={(next) => onChange(orNone(next))}
        />
      ) : (
        <PersonField {...shared} value={orNone(text(value))} onChange={(next) => onChange(next)} />
      )
    case 'file':
      // A value holds the name of the file (FM-1); the API stores no content yet.
      return (
        <FileInput
          {...shared}
          mode="input"
          value={null}
          {...(typeof value === 'string' ? { description: `Chosen: ${value}` } : {})}
          onChange={(next: File | File[] | null) => {
            const file = Array.isArray(next) ? next[0] : next
            onChange(file?.name)
          }}
        />
      )
    case 'signature':
      return <SignatureField field={field} value={value} onChange={onChange} error={error} />
    case 'static':
      return <p className={css.static}>{text(field.value) || label}</p>
    case 'repeating':
      return (
        <RowsField label={label} field={field} value={value} onChange={onChange} error={error} />
      )
  }
}

/** Choose a person by name; the value is the principal, never the name (ID-4). */
export function PersonField(props: {
  readonly label: string
  readonly value: string | undefined
  readonly onChange: (id: string | undefined) => void
  readonly isRequired?: boolean
  readonly status?: { readonly type: 'error'; readonly message: string }
  /** Leave these out, such as the person who has the task now. */
  readonly without?: readonly string[]
}): ReactNode {
  const { people, nameOf } = usePeople()
  const shown = people.filter((person) => props.without?.includes(person.id) !== true)
  const held = props.value
  return (
    <Selector
      label={props.label}
      isRequired={props.isRequired === true}
      {...(props.status === undefined ? {} : { status: props.status })}
      placeholder="Choose a person"
      hasSearch
      hasClear
      value={held ?? null}
      onChange={(next: string | null) => props.onChange(orNone(next))}
      options={[
        ...(held === undefined || shown.some((person) => person.id === held)
          ? []
          : [{ value: held, label: nameOf(held) }]),
        ...shown.map((person) => ({
          value: person.id,
          label: person.displayName,
          ...(person.title === undefined ? {} : { description: person.title }),
        })),
      ]}
    />
  )
}

type Row = Readonly<Record<string, JsonValue>>
const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
/** The one column of a row that a person typed as plain words (FM-1). */
const TEXT_COLUMN = 'text'

/** The rows of a repeating section. New rows get the columns that the rows before them have. */
function RowsField(props: {
  readonly label: string
  readonly field: FormField
  readonly value: JsonValue | undefined
  readonly onChange: (value: JsonValue | undefined) => void
  readonly error?: string | undefined
}): ReactNode {
  const { field, onChange, label } = props
  const rows = (Array.isArray(props.value) ? props.value : []).map((row) =>
    isRow(row) ? row : { [TEXT_COLUMN]: text(row as JsonValue) }
  )
  const known = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  const columns = known.length === 0 ? [TEXT_COLUMN] : known
  const numeric = (column: string): boolean => rows.some((row) => typeof row[column] === 'number')
  const write = (next: readonly Row[]): void => onChange(next.length === 0 ? undefined : next)
  return (
    <fieldset className={css.rows} data-field={field.key}>
      <legend className={css.label}>
        {label}
        {field.required ? <span className={css.required}> Required</span> : null}
      </legend>
      {rows.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a row has no identity but its place
        <div key={index} className={css.row}>
          {columns.map((column) =>
            numeric(column) ? (
              <NumberInput
                key={column}
                label={humanize(column)}
                isLabelHidden={index > 0}
                isWheelEnabled={false}
                value={typeof row[column] === 'number' ? (row[column] as number) : null}
                onChange={(next: number | null) =>
                  write(rows.map((held, at) => (at === index ? { ...held, [column]: next } : held)))
                }
              />
            ) : (
              <TextInput
                key={column}
                label={column === TEXT_COLUMN ? `Row ${index + 1}` : humanize(column)}
                isLabelHidden={index > 0 || column === TEXT_COLUMN}
                value={text(row[column])}
                onChange={(next) =>
                  write(rows.map((held, at) => (at === index ? { ...held, [column]: next } : held)))
                }
              />
            )
          )}
          <IconButton
            label={`Remove row ${index + 1}`}
            variant="ghost"
            icon={<Icon icon={TrashIcon} size="sm" />}
            data-remove-row={field.key}
            onClick={() => write(rows.filter((_, at) => at !== index))}
          />
        </div>
      ))}
      <span>
        <Button
          label="Add row"
          size="sm"
          icon={<Icon icon={PlusIcon} size="sm" />}
          data-add-row={field.key}
          onClick={() =>
            write([
              ...rows,
              Object.fromEntries(columns.map((column) => [column, numeric(column) ? null : ''])),
            ])
          }
        />
      </span>
      {props.error === undefined ? null : (
        <p className={css.error} data-error-for={field.key}>
          {props.error}
        </p>
      )}
    </fieldset>
  )
}
