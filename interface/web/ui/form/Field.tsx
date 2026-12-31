// The seventeen controls of a form (engine/definition.ts, FM-1), as one
// family: label, help, control, error, always in that order. It is controlled:
// the caller holds the value, this draws it. What is required, editable or
// visible is what the read says, and a refusal of the engine stands at the
// field it names (FM-3, FM-4, A9).

import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { CheckboxList, CheckboxListItem } from '@astryxdesign/core/CheckboxList'
import { DateInput } from '@astryxdesign/core/DateInput'
import { FormLayout } from '@astryxdesign/core/FormLayout'
import { Icon } from '@astryxdesign/core/Icon'
import { MultiSelector } from '@astryxdesign/core/MultiSelector'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList'
import { Selector } from '@astryxdesign/core/Selector'
import { TextArea } from '@astryxdesign/core/TextArea'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type SearchableItem, Typeahead, TypeaheadItem } from '@astryxdesign/core/Typeahead'
import { type ReactNode, useMemo } from 'react'
import type { FormField, JsonValue } from '../../../app/form.js'
import { search } from '../../../client/client.js'
import { type PersonRef, usePeople } from '../../lib/session.js'
import { humanize, moneyValue } from '../../lib/words.js'
import { AnswerValue } from '../answers.js'
import { LockIcon } from '../icons.js'
import { SignatureField } from '../signature.js'
import { Face } from '../status.js'
import { usePhone } from '../table.js'
import { FileField } from './FileField.js'
import css from './form.module.css'
import { RowsField } from './RowsField.js'
import { labelledColumns } from './rows.js'

export type { FormField, JsonValue }

/** How the edit of a field stands (I15): on this device, or with the server. */
export type SavedState = 'saved' | 'synced' | undefined

/**
 * `edit` is the form, `read` its answers in the same place, and `inactive` the
 * form in the builder: the same controls, out of reach of the keyboard.
 */
export type FieldMode = 'edit' | 'read' | 'inactive'

export interface FieldProps {
  readonly field: FormField
  readonly value: JsonValue | undefined
  readonly onChange?: (value: JsonValue | undefined) => void
  /** What the engine said about this field. */
  readonly error?: string | undefined
  readonly saved?: SavedState
  readonly mode?: FieldMode
  /** One line under the label. */
  readonly help?: string | undefined
  /** The focus left the field, so its form can be checked. */
  readonly onBlur?: () => void
  /** A date or a number was typed that nobody can read, so the value is still the one before. */
  readonly onUnreadable?: (is: boolean) => void
  /** The names that the read carries. */
  readonly names?: Readonly<Record<string, string>> | undefined
  /** The title of the section says the same as the label of the rows. */
  readonly titled?: boolean
  /** Another field of the same part says the total of these rows (`totalIsStated`). */
  readonly totalStated?: boolean
}

/**
 * Fields under each other, with the space that a form has. The mark goes to
 * the smaller part: "Optional" when most fields are required, else "Required".
 */
export function Fields(props: {
  readonly children: ReactNode
  readonly mostlyRequired?: boolean
}): ReactNode {
  return (
    <FormLayout
      defaultOptionality={props.mostlyRequired === true ? 'required' : 'optional'}
      defaultEntryErrorBehavior="blur-or-enter"
    >
      {props.children}
    </FormLayout>
  )
}

const text = (value: JsonValue | undefined): string =>
  value === undefined || value === null ? '' : String(value)
/** An empty answer omits its key; the validator never accepts ''. */
const orNone = (value: string | null | undefined): string | undefined =>
  value === null || value === undefined || value === '' ? undefined : value

/** The words over a field: its label, without the columns that a repeating section lists. */
export const labelOf = (field: Pick<FormField, 'key' | 'label' | 'control'>): string =>
  field.control === 'repeating'
    ? labelledColumns(field).title
    : (field.label ?? humanize(field.key))

/** One field of a form. */
export function Field(props: FieldProps): ReactNode {
  const { field, saved, mode = 'edit' } = props
  const row = (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears that the focus left the control inside
    <div
      className={css.field}
      data-field-row={field.key}
      data-control={field.control}
      data-required={field.required ? 'true' : undefined}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) props.onBlur?.()
      }}
    >
      <ControlOf {...props} />
      {mode !== 'edit' ? null : (
        // Only words to read: every field has them at once, and the page says it once.
        <span className="sr-only" data-sync={saved ?? ''} data-sync-for={field.key}>
          {saved === undefined ? '' : saved === 'saved' ? 'Saved on this device' : 'Saved'}
        </span>
      )}
    </div>
  )
  // The canvas of the builder shows the form as it is and takes no input.
  return mode === 'inactive' ? <div inert>{row}</div> : row
}

const nothing = (): void => undefined

function ControlOf(props: FieldProps): ReactNode {
  const { field, value, onChange = nothing, error, mode = 'edit', help = field.help } = props
  const { people } = usePeople()
  const phone = usePhone()
  const label = labelOf(field)
  const unread = {
    onEntryErrorChange: (wrong: object | null) => props.onUnreadable?.(wrong !== null),
  }
  // Every control of Astryx takes the same words for the same things.
  const shared = {
    label,
    isRequired: field.required,
    isOptional: !field.required,
    ...(help === undefined ? {} : { description: help }),
    ...(error === undefined ? {} : { status: { type: 'error' as const, message: error } }),
    ...(error === undefined ? {} : { 'data-error-for': field.key }),
  }
  const reads = mode === 'read' || (mode === 'edit' && !field.editable)
  if (reads && field.control !== 'signature' && field.control !== 'static') {
    return (
      <div className={css.group}>
        <span className={css.label}>
          {label}
          {mode === 'edit' ? (
            <span className={`${css.quiet} ${css.lock}`}>
              &nbsp;
              <Icon icon={LockIcon} size="xsm" color="inherit" />
              <span className="sr-only">Locked</span>
            </span>
          ) : null}
        </span>
        <AnswerValue
          control={field.control}
          value={value}
          label={field.label}
          currency={field.currency}
          names={props.names}
          totalStated={props.totalStated === true}
        />
      </div>
    )
  }
  switch (field.control) {
    case 'text':
      return (
        <TextInput
          {...shared}
          htmlName={field.key}
          autoComplete="off"
          value={text(value)}
          onChange={(next) => onChange(orNone(next))}
        />
      )
    case 'email':
      return (
        <TextInput
          {...shared}
          type="email"
          htmlName={field.key}
          inputMode="email"
          autoCapitalize="none"
          value={text(value)}
          onChange={(next) => onChange(orNone(next.trim()))}
        />
      )
    case 'phone':
      return (
        <TextInput
          {...shared}
          type="tel"
          htmlName={field.key}
          inputMode="tel"
          controlStyle={{ maxInlineSize: phone ? '100%' : 260 }}
          value={text(value)}
          onChange={(next) => onChange(orNone(next))}
        />
      )
    case 'long-text':
      return (
        <TextArea
          {...shared}
          rows={4}
          htmlName={field.key}
          value={text(value)}
          onChange={(next) => onChange(orNone(next))}
        />
      )
    case 'number':
      return (
        <NumberInput
          {...shared}
          {...unread}
          htmlName={field.key}
          controlStyle={{ maxInlineSize: phone ? '100%' : 160 }}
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
          {...unread}
          htmlName={field.key}
          controlStyle={{ maxInlineSize: phone ? '100%' : 200 }}
          step={0.01}
          isWheelEnabled={false}
          placeholder="0.00"
          {...(field.currency === undefined ? {} : { units: field.currency })}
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
          {...unread}
          controlStyle={{ maxInlineSize: phone ? '100%' : 200 }}
          hasClear={!field.required}
          {...(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
            ? { value: value as NonNullable<Parameters<typeof DateInput>[0]['value']> }
            : {})}
          onChange={(next) => onChange(orNone(next))}
        />
      )
    case 'select':
      return field.options.length > 0 && field.options.length <= 5 ? (
        <Options {...shared} field={field} value={value} onChange={onChange} />
      ) : (
        <Selector
          {...shared}
          htmlName={field.key}
          placeholder="Choose"
          hasClear
          hasSearch={field.options.length >= 10}
          options={[...field.options]}
          value={orNone(text(value)) ?? null}
          onChange={(next: string | null) => onChange(orNone(next))}
        />
      )
    case 'multi-select':
      return field.options.length <= 7 ? (
        <CheckboxList
          {...shared}
          density="compact"
          value={Array.isArray(value) ? value.map(String) : []}
          onChange={(next: string[]) => onChange(next.length === 0 ? undefined : next)}
        >
          {field.options.map((option) => (
            <CheckboxListItem key={option} value={option} label={option} />
          ))}
        </CheckboxList>
      ) : (
        <MultiSelector
          {...shared}
          htmlName={field.key}
          placeholder="Choose"
          triggerDisplay="labels"
          hasSearch={field.options.length >= 10}
          options={[...field.options]}
          value={Array.isArray(value) ? value.map(String) : []}
          onChange={(next) => onChange(next.length === 0 ? undefined : next)}
        />
      )
    case 'radio':
      return <Options {...shared} field={field} value={value} onChange={onChange} />
    case 'yes-no':
      return (
        <RadioList
          {...shared}
          orientation="horizontal"
          isClearable={!field.required}
          value={text(value)}
          onChange={(next: string | null) => onChange(orNone(next))}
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
      return (
        <PersonField
          label={label}
          isRequired={field.required}
          isOptional={!field.required}
          {...(help === undefined ? {} : { description: help })}
          {...(error === undefined ? {} : { status: { type: 'error' as const, message: error } })}
          people={people}
          value={orNone(text(value))}
          onChange={onChange}
        />
      )
    case 'file':
      return (
        <FileField
          field={field}
          label={label}
          help={help}
          value={value}
          onChange={onChange}
          error={error}
        />
      )
    case 'signature':
      return (
        <SignatureField
          field={mode === 'read' ? { ...field, editable: false } : field}
          value={value}
          onChange={onChange}
          error={error}
        />
      )
    case 'static':
      return <p className={css.help}>{text(field.value) || label}</p>
    case 'repeating':
      return (
        <RowsField
          field={field}
          onUnreadable={props.onUnreadable}
          value={value}
          onChange={onChange}
          error={error}
          titled={props.titled === true}
          totalStated={props.totalStated === true}
        />
      )
  }
}

/** Choices that all show: a press on the chosen one of an optional field takes it back. */
function Options(props: {
  readonly field: FormField
  readonly label: string
  readonly isRequired: boolean
  readonly isOptional: boolean
  readonly description?: string
  readonly status?: { readonly type: 'error'; readonly message: string }
  readonly value: JsonValue | undefined
  readonly onChange: (value: JsonValue | undefined) => void
}): ReactNode {
  const { field, value, onChange, ...shared } = props
  return (
    <RadioList
      {...shared}
      isClearable={!field.required}
      htmlName={field.key}
      value={text(value)}
      onChange={(next: string | null) => onChange(orNone(next))}
    >
      {field.options.map((option) => (
        <RadioListItem key={option} value={option} label={option} />
      ))}
    </RadioList>
  )
}

type PersonItem = SearchableItem<{ readonly title?: string | undefined }>

const personItem = (person: {
  readonly id: string
  readonly displayName: string
  readonly title?: string
}): PersonItem => ({
  id: person.id,
  label: person.displayName,
  auxiliaryData: { title: person.title },
})

/** The people that the search of the server names, for who may not read the directory. */
const findPeople = async (words: string): Promise<readonly PersonRef[]> =>
  (await search(words, 'people', 10)).people

/** Choose a person by name; the value is the principal, never the name (ID-4). */
export function PersonField(props: {
  readonly label: string
  readonly value: string | undefined
  readonly onChange: (id: string | undefined) => void
  readonly isRequired?: boolean
  readonly isOptional?: boolean
  readonly description?: string
  readonly status?: { readonly type: 'error'; readonly message: string }
  /** Leave these out, such as the person who has the task now. */
  readonly without?: readonly string[]
  readonly people?: readonly { readonly id: string; readonly displayName: string }[]
  /** Where the names come from for a reader who may not read the directory. */
  readonly find?: (words: string) => Promise<readonly PersonRef[]>
  /** The name of the chosen person, when a read carries it. */
  readonly name?: string | undefined
  /** The name goes with the id, for a page that says it in a sentence. */
  readonly onName?: (name: string | undefined) => void
}): ReactNode {
  const { people, nameOf } = usePeople()
  const { without, value: held, find = findPeople, onName } = props
  const left = without?.join(' ') ?? ''
  const source = useMemo(() => {
    const out = new Set(left.split(' '))
    const all = people.filter((person) => !out.has(person.id)).map(personItem)
    const fits = (query: string): PersonItem[] => {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean)
      return all.filter((item) => {
        const words2 = `${item.label} ${item.auxiliaryData?.title ?? ''}`.toLowerCase()
        return words.every((word) => words2.includes(word))
      })
    }
    return {
      bootstrap: () => all,
      // Who may not read the directory finds people through the search of the server.
      search: async (query: string): Promise<PersonItem[]> =>
        all.length > 0
          ? fits(query)
          : (await find(query)).filter((person) => !out.has(person.id)).map(personItem),
    }
  }, [people, left, find])
  const known = people.find((person) => person.id === held)
  return (
    <Typeahead<PersonItem>
      label={props.label}
      isRequired={props.isRequired === true}
      isOptional={props.isOptional === true}
      {...(props.description === undefined ? {} : { description: props.description })}
      {...(props.status === undefined ? {} : { status: props.status })}
      placeholder="Search by name or title"
      hasEntriesOnFocus={people.length > 0}
      maxMenuItems={8}
      searchSource={source}
      emptySearchText="No person matches"
      value={
        held === undefined
          ? null
          : known === undefined
            ? { id: held, label: props.name ?? nameOf(held) }
            : personItem(known)
      }
      onChange={(item) => {
        props.onChange(item?.id)
        onName?.(item?.label)
      }}
      renderItem={(item) => (
        <TypeaheadItem
          item={item}
          icon={<Face name={item.label} size={24} />}
          {...(item.auxiliaryData?.title === undefined
            ? {}
            : { description: item.auxiliaryData.title })}
        />
      )}
    />
  )
}
