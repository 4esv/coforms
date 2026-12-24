// The answers of a form to read, one part for each section, with what can be
// done with a section at the end of its title.

import { Heading } from '@astryxdesign/core/Heading'
import type { ReactNode } from 'react'
import { type AnswerEntry, Answers } from '../answers.js'
import { labelOf } from './Field.js'
import css from './form.module.css'
import type { FormState, Values } from './model.js'

export interface AnswerSection {
  readonly key: string
  readonly title?: string
  /** After the title: who answered and when. */
  readonly note?: ReactNode
  readonly answers: readonly AnswerEntry[]
  readonly action?: ReactNode
}

export function AnswerList(props: {
  readonly sections: readonly AnswerSection[]
  readonly names?: Readonly<Record<string, string>> | undefined
  /** The heading level of the section titles. */
  readonly level?: 2 | 3
}): ReactNode {
  return props.sections
    .filter((section) => section.answers.length > 0)
    .map((section) => (
      <section
        key={section.key}
        className={css.answerSection}
        aria-label={section.title === '' ? undefined : section.title}
        data-answers={section.key}
      >
        {section.title === undefined || section.title === '' ? null : (
          <div className={css.answerHead}>
            <span className={css.fold}>
              <Heading level={props.level ?? 2}>{section.title}</Heading>
              {section.note === undefined ? null : (
                <span className={css.count}>{section.note}</span>
              )}
            </span>
            {section.action}
          </div>
        )}
        <Answers answers={section.answers} names={props.names} />
      </section>
    ))
}

/** The sections of a form that somebody filled in, ready to read. */
export function answerSections(
  state: FormState,
  values: Values,
  action?: (key: string) => ReactNode
): readonly AnswerSection[] {
  // The rows of a table are in the one currency that the form uses.
  const currencies = new Set(state.fields.map((field) => field.currency).filter(Boolean))
  const only = currencies.size === 1 ? [...currencies][0] : undefined
  return state.sections.map((section) => ({
    key: section.key,
    title: section.title,
    answers: section.fields
      .filter((field) => field.control !== 'static')
      .map((field) => ({
        key: field.key,
        label: labelOf(field),
        control: field.control,
        value: values[field.key] ?? field.value,
        currency: field.currency ?? (field.control === 'repeating' ? only : undefined),
        titled:
          section.title !== '' && labelOf(field) === section.title && field.control === 'repeating',
      })),
    ...(action === undefined ? {} : { action: action(section.key) }),
  }))
}
