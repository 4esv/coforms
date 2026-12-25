// The parts of one step on the approval path (S20, WF-6): a line for each part
// with what came of it, and under it the people who decided and who still can.
// The tracker of the engine decides every state.

import type { ReactNode } from 'react'
import type { InstanceView, TrackerPart, TrackerStep } from '../../../client/client.js'
import { forWhom } from '../../lib/away.js'
import { type FieldWords, notNeeded } from '../../lib/conditions.js'
import { partName } from '../../lib/parts.js'
import { outcomePast, refuses } from '../../lib/words.js'
import { Away, Due, Person, When } from '../../ui/status.js'
import css from './request.module.css'

export function PartRows(props: {
  readonly step: TrackerStep
  /** The request has come to the step, so its people are known. */
  readonly reached: boolean
  readonly fields: FieldWords
  readonly nameOf: (id: string) => string
  readonly labels?: Readonly<Record<string, string>> | undefined
  /** The people of the open step who are away, with who stands in (AS-8). */
  readonly away?: InstanceView['away'] | undefined
}): ReactNode {
  const { step, reached, fields, nameOf, labels, away } = props
  return (
    <ul className={css.parts} data-parts="">
      {(step.parts ?? []).map((part) => {
        const made = (step.decisions ?? []).filter((one) => one.part === part.key)
        const waits = part.state === 'waiting'
        const off = part.state === 'skipped' || part.notNeeded === true
        return (
          <li key={part.key} data-part={part.key} data-state={part.state}>
            <div className={css.stepHead}>
              <span>{partName(part)}</span>
              <span className={css.quiet}>{stateWords(part, made.at(-1)?.outcome, labels)}</span>
            </div>
            {off ? <p className={css.quiet}>{notNeeded(part.condition, fields)}</p> : null}
            {waits && part.dueAt !== undefined ? (
              <p className={css.quiet}>
                <Due at={part.dueAt} inline />
              </p>
            ) : null}
            {!reached || off ? null : (
              <ul className={css.deciders}>
                {made.map((decision) => (
                  <li key={decision.actor}>
                    <span className={css.withAway}>
                      <Person id={decision.actor} name={nameOf(decision.actor)} />
                      {decision.standsFor === undefined ? null : (
                        <span className={css.quiet}>
                          {forWhom(nameOf(decision.standsFor)).trim()}
                        </span>
                      )}
                    </span>
                    <span className={css.verdictAt}>
                      <span
                        className={css.verdict}
                        data-tone={refuses(decision.outcome) ? 'error' : undefined}
                      >
                        {outcomePast(decision.outcome, labels?.[decision.outcome])}
                      </span>
                      {decision.at === undefined ? null : (
                        <span className={css.quiet}>
                          <When at={decision.at} />
                        </span>
                      )}
                    </span>
                    {decision.comment === undefined ? null : (
                      <blockquote>{decision.comment}</blockquote>
                    )}
                  </li>
                ))}
                {(waits ? (part.pending ?? []) : []).map((id) => (
                  <li key={id}>
                    <span className={css.withAway}>
                      <Person id={id} name={nameOf(id)} />
                      <Away note={away?.[id]} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** What came of a part: "Approved", "1 of 2 approved", "Waiting", "Not decided". */
export function stateWords(
  part: TrackerPart,
  outcome: string | undefined,
  labels?: Readonly<Record<string, string>>
): string {
  if (part.state === 'approved') return 'Approved'
  if (part.state === 'decided' && outcome !== undefined) {
    return outcomePast(outcome, labels?.[outcome])
  }
  // Another part ended the step before this one decided.
  if (part.state === 'closed') return 'Did not decide'
  if (part.state !== 'waiting') return ''
  if (part.unroutable === true) return 'Too few people'
  const required = part.required ?? 1
  return required > 1 ? `${part.approvals ?? 0} of ${required} approved` : 'Waiting'
}
