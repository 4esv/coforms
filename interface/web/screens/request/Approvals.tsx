// The steps of a request: who acted, what came of it, whose turn it is and
// what is left (VT-2). The tracker of the engine decides every state.

import { Icon } from '@astryxdesign/core/Icon'
import type { ReactNode } from 'react'
import { groupOf } from '../../../app/format.js'
import type { InstanceView, TimelineEntry, TrackerStep } from '../../../client/client.js'
import type { PublishedForm } from '../../data/request.js'
import type { RequestRow } from '../../data/requests.js'
import { usePeople } from '../../lib/session.js'
import { conditionWords, humanize, outcomePast, refuses, returns } from '../../lib/words.js'
import { Due, Person, When } from '../../ui/status.js'
import css from './request.module.css'

type Look = 'done' | 'refused' | 'returned' | 'current' | 'skipped' | 'later'

function lookOf(step: TrackerStep, view: InstanceView): Look {
  if (step.state === 'skipped') return 'skipped'
  if (step.key === view.status.currentStep) return 'current'
  if (step.state === 'completed') {
    if (step.outcome !== undefined && refuses(step.outcome)) return 'refused'
    if (step.outcome !== undefined && returns(step.outcome)) return 'returned'
    return 'done'
  }
  if (step.state === 'sent-back') return 'returned'
  return 'later'
}

const MARK: Partial<Record<Look, 'check' | 'close'>> = { done: 'check', refused: 'close' }

export function Approvals(props: {
  readonly view: InstanceView
  readonly row?: RequestRow | undefined
  readonly form?: PublishedForm | undefined
  /** The history names who acted on a step that ended, and with what outcome. */
  readonly timeline?: readonly TimelineEntry[] | undefined
  /** One line for each step: for a preview. */
  readonly compact?: boolean
}): ReactNode {
  const { view, row, compact = false } = props
  const { nameOf } = usePeople()
  const fields = new Map((props.form?.fields ?? []).map((field) => [field.key, field] as const))
  const first = view.tracker[0]?.key
  const acts = new Map<string, TimelineEntry>()
  for (const entry of props.timeline ?? []) {
    if (entry.step === undefined || entry.undone === true) continue
    if (entry.type === 'step.completed@1' || entry.type === 'step.decided@1')
      acts.set(entry.step, entry)
    if (entry.type === 'step.sent-back@1') acts.delete(entry.step)
  }
  return (
    <ol className={css.steps} data-tracker="">
      {view.tracker.map((tracked) => {
        const act =
          tracked.state === 'completed' && groupOf(tracked) === undefined
            ? acts.get(tracked.key)
            : undefined
        const outcomeOf = tracked.outcome ?? act?.outcome
        const holder = tracked.holder ?? act?.actor
        const step: TrackerStep = {
          ...tracked,
          ...(outcomeOf === undefined ? {} : { outcome: outcomeOf }),
          ...(holder === undefined ? {} : { holder }),
        }
        const look = lookOf(step, view)
        const group = groupOf(step)
        const outcome =
          look === 'skipped'
            ? 'Skipped'
            : look === 'current'
              ? group === undefined
                ? view.status.queue !== undefined
                  ? 'No assignee'
                  : step.holder === undefined
                    ? 'Waiting'
                    : 'In review'
                : `${group.approvals} of ${group.required} approved`
              : look === 'later'
                ? ''
                : step.outcome === undefined
                  ? step.key === first
                    ? 'Submitted'
                    : 'Completed'
                  : step.key === first && step.outcome === 'submit'
                    ? 'Submitted'
                    : humanize(step.outcome) === humanize(step.key)
                      ? 'Completed'
                      : outcomePast(step.outcome)
        const waits =
          look === 'current' && step.holder === undefined && group === undefined
            ? (row?.assignees ?? [])
            : []
        return (
          <li key={step.key} data-look={look} data-step={step.key} data-state={step.state}>
            <span className={css.stepMark} aria-hidden="true">
              {MARK[look] === undefined ? null : (
                <Icon icon={MARK[look] as 'check'} size="xsm" color="inherit" />
              )}
            </span>
            <div className={css.stepBody}>
              <div className={css.stepHead}>
                <strong>{humanize(step.key)}</strong>
                {outcome === '' ? null : <span className={css.quiet}>{outcome}</span>}
              </div>
              {look === 'later' || look === 'skipped' ? null : (
                <div className={css.stepFacts}>
                  {step.holder === undefined ? null : (
                    <Person id={step.holder} name={nameOf(step.holder, view.names)} />
                  )}
                  {look === 'current' ? (
                    step.dueAt === undefined ? null : (
                      <span className={css.quiet}>
                        Due <Due inline at={step.dueAt} />
                      </span>
                    )
                  ) : (
                    <span className={css.quiet}>
                      <When at={step.lastActivityAt} />
                    </span>
                  )}
                </div>
              )}
              {waits.length === 0 ? null : (
                <div className={css.stepFacts}>
                  <span className={css.quiet}>Not claimed. Can act:</span>
                  {waits.slice(0, 3).map((person) => (
                    <Person key={person.id} id={person.id} name={person.displayName} />
                  ))}
                  {(row?.assigneeCount ?? 0) > 3 ? (
                    <span className={css.quiet}>{`+${(row?.assigneeCount ?? 0) - 3}`}</span>
                  ) : null}
                </div>
              )}
              {compact || group === undefined ? null : (
                <ul className={css.deciders}>
                  {group.decisions.map((decision) => (
                    <li key={decision.actor}>
                      <Person id={decision.actor} name={nameOf(decision.actor, view.names)} />
                      <span
                        className={css.verdict}
                        data-tone={refuses(decision.outcome) ? 'error' : undefined}
                      >
                        {outcomePast(decision.outcome)}
                      </span>
                      {decision.comment === undefined ? null : (
                        <blockquote>{decision.comment}</blockquote>
                      )}
                    </li>
                  ))}
                  {look !== 'current'
                    ? null
                    : group.pending.map((id) => (
                        <li key={id}>
                          <Person id={id} name={nameOf(id, view.names)} />
                          <span className={css.quiet}>Waiting</span>
                        </li>
                      ))}
                </ul>
              )}
              {compact || step.comment === undefined || group !== undefined ? null : (
                <blockquote>{step.comment}</blockquote>
              )}
              {look === 'skipped' && step.condition !== undefined && !compact ? (
                <p className={css.quiet}>{conditionWords(step.condition, fields)}</p>
              ) : null}
              {look !== 'current' || compact ? null : (
                <>
                  {step.reminderSentAt === undefined ? null : (
                    <p className={css.quiet}>
                      Reminder sent <When at={step.reminderSentAt} />
                    </p>
                  )}
                  {step.escalatedAt === undefined ? null : (
                    <p className={css.quiet}>
                      Escalated <When at={step.escalatedAt} />
                    </p>
                  )}
                </>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
