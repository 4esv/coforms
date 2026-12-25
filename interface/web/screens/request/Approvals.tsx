// The steps of a request: who acted, what came of it, whose turn it is and
// what is left (VT-2). The tracker of the engine decides every state.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { type ReactNode, useState } from 'react'
import { groupOf } from '../../../app/format.js'
import type { InstanceView, TimelineEntry, TrackerStep } from '../../../client/client.js'
import type { PublishedForm } from '../../data/request.js'
import type { RequestRow } from '../../data/requests.js'
import { forWhom } from '../../lib/away.js'
import { notNeeded } from '../../lib/conditions.js'
import { approvedWords, partsSentence } from '../../lib/parts.js'
import { usePeople } from '../../lib/session.js'
import { count, humanize, outcomePast, preparedWords, refuses, returns } from '../../lib/words.js'
import { Away, Due, Person, When } from '../../ui/status.js'
import { actsOf } from './acts.js'
import { stepName } from './names.js'
import { PartRows } from './PartRows.js'
import css from './request.module.css'

/** A step that was skipped, or one to come that the answers of now leave out. */
const leftOut = (step: TrackerStep): boolean => step.state === 'skipped' || step.notNeeded === true

type Look = 'done' | 'refused' | 'returned' | 'current' | 'skipped' | 'later'

function lookOf(step: TrackerStep, view: InstanceView): Look {
  if (leftOut(step)) return 'skipped'
  if (step.key === view.status.currentStep) return 'current'
  if (step.state === 'completed') {
    if (step.outcome !== undefined && refuses(step.outcome)) return 'refused'
    if (step.outcome !== undefined && returns(step.outcome)) return 'returned'
    return 'done'
  }
  if (step.state === 'sent-back') return 'returned'
  return 'later'
}

/** "Approved"; an outcome that is no act, as "No conflict", stands as it is. */
const ended = (outcome: string, label: string | undefined): string => {
  const past = outcomePast(outcome, label)
  return past.startsWith('Chose') ? (label ?? humanize(outcome)) : past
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
  const fields = new Map<
    string,
    { label: string; control?: string; currency?: string | undefined }
  >([
    ...view.fields.map(
      ({ key, label, control, currency }) =>
        [key, { label: label ?? humanize(key), control, currency }] as const
    ),
    ...(props.form?.fields ?? []).map((field) => [field.key, field] as const),
  ])
  const first = view.tracker[0]?.key
  const acts = actsOf(props.timeline)
  const most = compact ? 2 : 4
  const [unfolded, setUnfolded] = useState(false)
  // Steps that are not needed and stand next to each other are one line until somebody asks.
  const runs: (readonly TrackerStep[])[] = []
  for (const step of view.tracker) {
    const last = runs.at(-1)
    if (leftOut(step) && last?.[0] !== undefined && leftOut(last[0]))
      runs[runs.length - 1] = [...last, step]
    else runs.push([step])
  }
  return (
    <ol className={css.steps} data-tracker="">
      {runs.map((run) => {
        if (run.length > 1 && !unfolded) {
          return (
            <li key={run[0]?.key} data-look="skipped" data-skipped={run.length}>
              <span className={css.stepMark} aria-hidden="true" />
              <div className={css.stepHead}>
                <span
                  className={css.quiet}
                  title={run.map((one) => stepName(view, one.key)).join(', ')}
                >
                  {`${count(run.length, 'step')} not needed`}
                </span>
                <Button
                  label="Show"
                  aria-label={`Show the ${run.length} steps that are not needed`}
                  size="sm"
                  variant="ghost"
                  onClick={() => setUnfolded(true)}
                />
              </div>
            </li>
          )
        }
        return run.map(stepRow)
      })}
    </ol>
  )

  /** "for Ruth Okafor", behind the person who acted in her place. */
  function InPlace({ of }: { readonly of: string | undefined }): ReactNode {
    return of === undefined ? null : (
      <span className={css.quiet}>{forWhom(nameOf(of, view.names)).trim()}</span>
    )
  }

  function stepRow(tracked: TrackerStep): ReactNode {
    const act = tracked.state === 'completed' ? acts.get(tracked.key) : undefined
    const outcomeOf = tracked.outcome ?? act?.outcome
    // Who acted stands before the person that they acted for (AS-8).
    const holder =
      groupOf(tracked) !== undefined
        ? undefined
        : act?.standsFor !== undefined
          ? act.actor
          : (tracked.holder ?? act?.actor)
    const step: TrackerStep = {
      ...tracked,
      ...(outcomeOf === undefined ? {} : { outcome: outcomeOf }),
      ...(holder === undefined ? {} : { holder }),
    }
    const look = lookOf(step, view)
    const words = step.comment ?? act?.comment
    const prepared = look === 'current' || act === undefined ? undefined : act
    const group = groupOf(step)
    const outcome =
      look === 'skipped'
        ? ''
        : look === 'current'
          ? group === undefined
            ? view.status.queue !== undefined
              ? 'No assignee'
              : step.holder === undefined
                ? 'Waiting'
                : 'In review'
            : (approvedWords(step) ?? '')
          : look === 'later'
            ? view.status.currentStep === undefined
              ? 'Not reached'
              : ''
            : step.outcome === undefined
              ? step.key === first
                ? 'Submitted'
                : 'Completed'
              : step.key === first && step.outcome === 'submit'
                ? 'Submitted'
                : humanize(step.outcome) === humanize(step.key)
                  ? 'Completed'
                  : ended(step.outcome, act?.outcomeLabel)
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
            <strong>{stepName(view, step.key)}</strong>
            {outcome === '' ? null : <span className={css.quiet}>{outcome}</span>}
          </div>
          {look === 'later' || look === 'skipped' ? null : (
            <div className={css.stepFacts}>
              {step.holder === undefined ? null : (
                <span className={css.withAway}>
                  <Person id={step.holder} name={nameOf(step.holder, view.names)} />
                  <InPlace of={act?.standsFor} />
                  {look === 'current' ? <Away note={view.away?.[step.holder]} /> : null}
                </span>
              )}
              {look === 'current' ? (
                step.dueAt === undefined || (step.parts !== undefined && !compact) ? null : (
                  <span className={css.quiet}>
                    <Due at={step.dueAt} inline />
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
            <div className={css.waiting}>
              {waits.length === 1 ? null : <span className={css.quiet}>One of these people:</span>}
              {waits.slice(0, most).map((person) => (
                <span key={person.id} className={css.withAway}>
                  <Person id={person.id} name={person.displayName} />
                  <Away note={person.away} />
                </span>
              ))}
              {(row?.assigneeCount ?? 0) > most ? (
                <span className={css.quiet}>{`${(row?.assigneeCount ?? 0) - most} more`}</span>
              ) : null}
            </div>
          )}
          {step.parts === undefined || look === 'skipped' ? null : compact ? (
            look === 'current' ? (
              <p className={css.quiet}>{partsSentence(step.parts)}</p>
            ) : null
          ) : (
            <PartRows
              step={step}
              reached={look !== 'later'}
              fields={fields}
              nameOf={(id) => nameOf(id, view.names)}
              labels={view.outcomeLabels}
              away={view.away}
            />
          )}
          {compact || group === undefined || step.parts !== undefined ? null : (
            <ul className={css.deciders}>
              {group.decisions.map((decision) => (
                <li key={decision.actor}>
                  <span className={css.withAway}>
                    <Person id={decision.actor} name={nameOf(decision.actor, view.names)} />
                    <InPlace of={decision.standsFor} />
                  </span>
                  <span className={css.verdictAt}>
                    <span
                      className={css.verdict}
                      data-tone={refuses(decision.outcome) ? 'error' : undefined}
                    >
                      {outcomePast(decision.outcome)}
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
              {look !== 'current'
                ? null
                : group.pending.map((id) => (
                    <li key={id}>
                      <span className={css.withAway}>
                        <Person id={id} name={nameOf(id, view.names)} />
                        <Away note={view.away?.[id]} />
                      </span>
                      <span className={css.quiet}>Waiting</span>
                    </li>
                  ))}
            </ul>
          )}
          {compact || words === undefined || group !== undefined ? null : (
            <blockquote>{words}</blockquote>
          )}
          {compact || prepared === undefined ? null : (
            <WithAgent entry={prepared} who={nameOf(prepared.actor, view.names)} />
          )}
          {look === 'skipped' ? (
            <p className={css.quiet}>
              {compact ? 'Not needed' : notNeeded(step.condition, fields)}
            </p>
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
  }
}

/** What an agent had to do with a step that ended: it sent it, or it prepared the decision (AG-2, AG-4). */
function WithAgent(props: { readonly entry: TimelineEntry; readonly who: string }): ReactNode {
  const { agent, prepared } = props.entry
  const words = preparedWords(prepared, props.who) ?? (agent && `Through ${agent.name}`)
  return words === undefined ? null : (
    <p className={css.quiet} data-with-agent="">
      {words}
    </p>
  )
}
