// The steps of a request from the first to the last: what each is, who has it,
// and how it ended. A state has a word and a mark, never a colour alone.

import { Icon } from '@astryxdesign/core/Icon'
import type { ReactNode } from 'react'
import type { Tone } from '../../lib/words.js'
import { Person } from '../status.js'
import css from './form.module.css'

export type StepLook = 'done' | 'current' | 'waiting' | 'returned' | 'rejected' | 'skipped' | 'next'

export interface StepItem {
  readonly key: string
  readonly title: string
  readonly state: StepLook
  /** How it ended, or how it stands: "Approved", "2 of 3 approved". */
  readonly words?: string
  readonly who?: ReactNode
  readonly when?: ReactNode
  /** The reason of a skip, a comment, when it happens. */
  readonly note?: ReactNode
  readonly people?: readonly {
    readonly id: string
    readonly name: string
    readonly words: string
    readonly tone: Tone
  }[]
  readonly end?: ReactNode
}

const MARK: Readonly<Partial<Record<StepLook, 'check' | 'close'>>> = {
  done: 'check',
  rejected: 'close',
}

export function Steps(props: {
  readonly label: string
  readonly steps: readonly StepItem[]
  /** The number of the first one. */
  readonly from?: number
}): ReactNode {
  const from = props.from ?? 1
  return (
    <ol className={css.steps} aria-label={props.label} data-steps="">
      {props.steps.map((step, index) => (
        <li
          key={step.key}
          className={css.step}
          data-step={step.key}
          data-state={step.state}
          aria-current={step.state === 'current' ? 'step' : undefined}
        >
          <span className={css.mark} aria-hidden="true">
            {MARK[step.state] === undefined ? (
              step.state === 'skipped' ? (
                '–'
              ) : (
                from + index
              )
            ) : (
              <Icon icon={MARK[step.state] as 'check'} size="xsm" color="inherit" />
            )}
          </span>
          <div className={css.stepBody}>
            <div className={css.stepHead}>
              <strong>{step.title}</strong>
              {step.words === undefined ? (
                step.end
              ) : (
                <span className={css.count}>{step.words}</span>
              )}
            </div>
            {step.who === undefined && step.when === undefined ? null : (
              <div className={css.stepFacts}>
                {step.who}
                {step.when}
              </div>
            )}
            {step.note === undefined ? null : <div className={css.stepFacts}>{step.note}</div>}
            {step.people === undefined || step.people.length === 0 ? null : (
              <ul className={css.stepPeople}>
                {step.people.map((person) => (
                  <li key={person.id}>
                    <Person id={person.id} name={person.name} />
                    <span className={css.tone} data-tone={person.tone}>
                      {person.words}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </li>
      ))}
    </ol>
  )
}
