// A whole form: its sections with their questions, in one column. A section
// that starts closed says how much of it is answered, and a field that a rule
// brings in appears at its place while the focus stays where it is.

import { Collapsible } from '@astryxdesign/core/Collapsible'
import { Heading } from '@astryxdesign/core/Heading'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { JsonValue } from '../../../app/form.js'
import { Field, type FieldMode, Fields, labelOf, type SavedState } from './Field.js'
import css from './form.module.css'
import type { FormState, SectionState, Values } from './model.js'
import { totalIsStated } from './rows.js'

export const sectionAnchor = (key: string): string => `section-${key}`
const fieldAnchor = (key: string): string => `field-${key}`

/** How the page moves to a place: at once for a person who asked for less motion. */
const motion = (): ScrollBehavior =>
  globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true ? 'auto' : 'smooth'

/** Bring a section into view and the keyboard to its start, so Tab goes on from there. */
export function goToSection(key: string): void {
  const section = document.getElementById(sectionAnchor(key))
  section?.scrollIntoView({ block: 'start', behavior: motion() })
  // The sheet of a phone gives the focus back as it closes, so this comes after it.
  requestAnimationFrame(() => section?.focus({ preventScroll: true }))
}

/** Bring a field into view and put the focus in it. */
export function focusField(key: string): void {
  const row = document.getElementById(fieldAnchor(key))
  if (row === null) return
  row.scrollIntoView({ block: 'center', behavior: motion() })
  // Where a field has several controls, as a signature, the one that is wrong comes first.
  const control =
    row.querySelector<HTMLElement>(':is(input, textarea, [role=combobox])[aria-invalid=true]') ??
    row.querySelector<HTMLElement>(
      'input:not([type=hidden]), textarea, select, [role=combobox], [role=radio], button'
    )
  control?.focus({ preventScroll: true })
}

export interface FormSectionsProps {
  readonly state: FormState
  readonly values: Values
  readonly onChange?: (key: string, value: JsonValue | undefined) => void
  readonly onLeave?: (key: string) => void
  /** A field holds a date or a number that nobody can read, or no longer does. */
  readonly onUnreadable?: (key: string, is: boolean) => void
  readonly errors?: Readonly<Record<string, string>>
  readonly saved?: Readonly<Record<string, SavedState>>
  readonly mode?: FieldMode
  readonly names?: Readonly<Record<string, string>> | undefined
  /** Under a field: the comment that asked for a change. */
  readonly under?: (key: string) => ReactNode
}

export function FormSections(props: FormSectionsProps): ReactNode {
  const { state, errors = {} } = props
  const asks = state.fields.filter((field) => field.control !== 'static')
  const mostlyRequired = asks.filter((field) => field.required).length * 2 >= asks.length
  // What came in after the first look is announced, once.
  const seen = useRef<ReadonlySet<string> | undefined>(undefined)
  const [news, setNews] = useState('')
  const keys = state.fields.map((field) => field.key).join(' ')
  // biome-ignore lint/correctness/useExhaustiveDependencies: the keys stand for the fields
  useEffect(() => {
    const now = new Set(keys.split(' '))
    const before = seen.current
    seen.current = now
    if (before === undefined) return
    const came = state.fields.filter(
      (field) => !before.has(field.key) && field.control !== 'static'
    )
    if (came.length > 0) setNews(`Added to the form: ${came.map(labelOf).join(', ')}`)
  }, [keys])
  const first = seen.current

  const fieldsOf = (section: SectionState): ReactNode => (
    <Fields mostlyRequired={mostlyRequired}>
      {section.fields.map((field) => (
        <div
          key={field.key}
          id={fieldAnchor(field.key)}
          className={first !== undefined && !first.has(field.key) ? css.arrive : css.field}
        >
          <Field
            field={field}
            value={props.values[field.key] ?? field.value}
            onChange={(value) => props.onChange?.(field.key, value)}
            onBlur={() => props.onLeave?.(field.key)}
            onUnreadable={(is) => props.onUnreadable?.(field.key, is)}
            error={errors[field.key]}
            saved={props.saved?.[field.key]}
            mode={props.mode ?? 'edit'}
            names={props.names}
            titled={
              field.control === 'repeating' &&
              section.title !== '' &&
              labelOf(field) === section.title
            }
            totalStated={
              field.control === 'repeating' &&
              totalIsStated(
                field,
                props.values[field.key] ?? field.value,
                section.fields.map(({ key, control, value }) => ({
                  control,
                  value: props.values[key] ?? value,
                }))
              )
            }
          />
          {props.under?.(field.key)}
        </div>
      ))}
    </Fields>
  )
  return (
    <div className={css.sections}>
      <span className="sr-only" role="status">
        {news}
      </span>
      {state.sections.map((section) =>
        section.title === '' ? (
          <div key="" className={css.section}>
            {fieldsOf(section)}
          </div>
        ) : (
          <section
            key={section.key}
            id={sectionAnchor(section.key)}
            tabIndex={-1}
            className={css.section}
            aria-label={section.title}
            data-section={section.key}
          >
            {section.collapsed && props.mode !== 'inactive' ? (
              <Folded
                section={section}
                open={section.fields.some((f) => errors[f.key] !== undefined)}
              >
                {fieldsOf(section)}
              </Folded>
            ) : (
              <>
                <div className={css.sectionHead}>
                  <Heading level={2}>{section.title}</Heading>
                </div>
                {fieldsOf(section)}
              </>
            )}
          </section>
        )
      )}
    </div>
  )
}

function Folded(props: {
  readonly section: SectionState
  /** Something inside needs the reader. */
  readonly open: boolean
  readonly children: ReactNode
}): ReactNode {
  const { section } = props
  const [open, setOpen] = useState(false)
  return (
    <Collapsible
      isOpen={open || props.open}
      onOpenChange={setOpen}
      trigger={
        <span className={css.fold}>
          <Heading level={2}>{section.title}</Heading>
          <span className={css.count}>{`${section.answered} of ${section.count} answered`}</span>
        </span>
      }
    >
      <div style={{ paddingBlockStart: 'var(--spacing-4)' }}>{props.children}</div>
    </Collapsible>
  )
}
