// The audit log of a request (S15, I4): every event in the order of the log,
// with the time to the second and its zone, and under each what it changed.

import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { Icon } from '@astryxdesign/core/Icon'
import { type ReactNode, useState } from 'react'
import { timelineLabel } from '../../../app/format.js'
import {
  type InstanceView,
  readInstanceTimeline,
  type TimelineEntry,
} from '../../../client/client.js'
import { type PublishedForm, useEvents } from '../../data/request.js'
import { notNeeded } from '../../lib/conditions.js'
import { partName } from '../../lib/parts.js'
import { useQuery } from '../../lib/query.js'
import { usePeople } from '../../lib/session.js'
import { logTime, outcomePast, preparedWords, throughActs, zoneName } from '../../lib/words.js'
import { ErrorState, TextSkeleton } from '../../ui/page.js'
import { ChangeRow } from './Changes.js'
import { type AuditEntry, auditOf } from './history.js'
import { outcomeName, stepName } from './names.js'
import css from './request.module.css'
import { eventWords } from './sentences.js'

const second = (at: number): string => logTime(at, Date.now())
const whole = (at: number): string => `${second(at)} ${zoneName(at)}`

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

export function Audit(props: {
  readonly view: InstanceView
  readonly form: PublishedForm | undefined
  /** The same events as the timeline has them: it names the agents (AG-2). */
  readonly timeline: readonly TimelineEntry[] | undefined
  readonly labelOf: (field: string) => string
}): ReactNode {
  const { view } = props
  const { nameOf } = usePeople()
  const told = new Map((props.timeline ?? []).map((entry) => [entry.seq, entry] as const))
  const events = useEvents(view.instanceId, true)
  const [withForm, setWithForm] = useState(false)
  // The changes to the form while the request ran, for who may read them (VT-5, I8).
  const form = useQuery(withForm ? ['request', view.instanceId, 'timeline', 'changes'] : null, () =>
    readInstanceTimeline(view.instanceId, '1')
  )
  if (events.data === undefined) {
    return events.problem === undefined ? (
      <TextSkeleton lines={8} />
    ) : (
      <ErrorState problem={events.problem} what="The audit log" compact />
    )
  }
  const name = (id: string): string => nameOf(id, view.names)
  const changes = (form.data ?? []).filter((entry) => entry.type.startsWith('config.'))
  // One order for the request and its form: the order of the log (I4).
  const rows: readonly (readonly [number, ReactNode])[] = [
    ...auditOf(events.data).map(
      (entry) =>
        [
          entry.event.seq,
          <AuditRow
            key={entry.event.seq}
            entry={entry}
            told={told.get(entry.event.seq)}
            view={view}
            form={props.form}
            labelOf={props.labelOf}
            nameOf={name}
          />,
        ] as const
    ),
    ...changes.map(
      (entry) =>
        [
          entry.seq,
          <FormChange
            key={entry.seq}
            entry={entry}
            who={entry.actor === undefined ? 'CoForms' : name(entry.actor)}
          />,
        ] as const
    ),
  ]
  return (
    <div className={css.audit}>
      <CheckboxInput
        label="Include changes to the form"
        value={withForm}
        onChange={setWithForm}
        data-timeline-changes=""
      />
      {form.problem === undefined ? null : <p className={css.quiet}>{form.problem.message}</p>}
      {form.data === undefined || changes.length > 0 ? null : (
        <p className={css.quiet}>The form did not change.</p>
      )}
      <p className={css.quiet}>
        {`${rows.length} events, newest first. Times are in ${zoneName(Date.now())}.`}
      </p>
      <ol>{[...rows].sort(([a], [b]) => b - a).map(([, row]) => row)}</ol>
    </div>
  )
}

function FormChange(props: { readonly entry: TimelineEntry; readonly who: string }): ReactNode {
  const { entry } = props
  return (
    <li
      className={css.auditForm}
      data-timeline-seq={entry.seq}
      data-timeline-type={entry.type}
      data-of-form=""
    >
      <span>
        <strong>{props.who}</strong>
        {` ${timelineLabel(entry.type)}`}
      </span>
      <time dateTime={new Date(entry.at).toISOString()} title={whole(entry.at)}>
        {second(entry.at)}
      </time>
    </li>
  )
}

function AuditRow(props: {
  readonly entry: AuditEntry
  readonly told: TimelineEntry | undefined
  readonly view: InstanceView
  readonly form: PublishedForm | undefined
  readonly labelOf: (field: string) => string
  readonly nameOf: (id: string) => string
}): ReactNode {
  const { event, undone } = props.entry
  const { view, nameOf } = props
  const [open, setOpen] = useState(false)
  const { payload } = event
  const step = text(payload.step) ?? text(payload.from)
  const outcome = text(payload.outcome)
  const readable = new Set(view.fields.map((field) => field.key))
  const changes = props.entry.changes.filter((change) => readable.has(change.key))
  const fields = new Map((props.form?.fields ?? []).map((field) => [field.key, field] as const))
  const skipped = (Array.isArray(payload.skipped) ? payload.skipped : []) as readonly {
    readonly step: string
    readonly condition?: unknown
  }[]
  const words = text(payload.comment) ?? text(payload.reason) ?? text(payload.text)
  const people = (key: string): string | undefined => {
    const id = text(payload[key])
    return id === undefined ? undefined : nameOf(id)
  }
  const proposal = event.type === 'task.prepared@1'
  const who = event.actor === undefined ? 'CoForms' : nameOf(event.actor)
  const facts: readonly (readonly [string, string | undefined])[] = [
    ['Time', whole(event.at)],
    proposal
      ? ['Proposed', outcome && outcomeName(view, outcome)]
      : [
          'Outcome',
          outcome === undefined ? undefined : outcomePast(outcome, view.outcomeLabels?.[outcome]),
        ],
    ['Agent', props.told?.agent?.name],
    ['Prepared', preparedWords(props.told?.prepared, who)],
    [
      event.type === 'step.sent-back@1' ? 'Returned to' : 'Assigned to',
      event.type === 'step.sent-back@1'
        ? text(payload.to) && stepName(view, String(payload.to))
        : (people('holder') ?? people('to')),
    ],
    ['In the place of', people('standsFor')],
    ['Next step', text(payload.currentStep) && stepName(view, String(payload.currentStep))],
    ['Comment', words],
    [
      'Skipped',
      skipped.length === 0
        ? undefined
        : skipped
            .map((one) => `${stepName(view, one.step)}: ${notNeeded(one.condition, fields)}`)
            .join('. '),
    ],
    ['Event', event.type],
    ['Reference', event.operationId],
  ]
  const part = view.tracker
    .find((one) => one.key === step)
    ?.parts?.find((one) => one.key === payload.part)
  const partLabel = part === undefined ? undefined : partName(part)
  const label = eventWords(
    { type: event.type, step, outcome, partLabel, forWhom: people('standsFor') },
    view.tracker[0]?.key,
    (key) => stepName(view, key)
  )
  return (
    <li
      data-timeline-seq={event.seq}
      data-timeline-type={event.type}
      data-timeline-undone={undone ? '' : undefined}
    >
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon icon={open ? 'chevronDown' : 'chevronRight'} size="xsm" color="secondary" />
        <span className={css.auditWhat}>
          <span>
            <strong>{throughActs(who, props.told?.agent)}</strong>
            {` ${label}`}
            {undone ? <span className={css.quiet}> (undone)</span> : null}
          </span>
          <span className={css.quiet}>
            {changes.length === 0
              ? null
              : `${changes.length} ${changes.length === 1 ? 'answer' : 'answers'} changed`}
          </span>
        </span>
        <time dateTime={new Date(event.at).toISOString()}>{second(event.at)}</time>
      </button>
      {open ? (
        <div className={css.auditDetail}>
          <dl className={css.auditFacts}>
            {facts.map(([key, value]) =>
              value === undefined || value === '' ? null : (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{value}</dd>
                </div>
              )
            )}
          </dl>
          {changes.length === 0 ? null : (
            <dl className={css.changes}>
              {changes.map((change) => (
                <ChangeRow
                  key={change.key}
                  change={change}
                  label={props.labelOf(change.key)}
                  control={fields.get(change.key)?.control ?? 'text'}
                  currency={fields.get(change.key)?.currency}
                  nameOf={nameOf}
                />
              ))}
            </dl>
          )}
        </div>
      ) : null}
    </li>
  )
}
