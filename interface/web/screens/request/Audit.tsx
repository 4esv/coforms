// The audit log of a request (S15, I4): every event in the order of the log,
// with the time to the second and its zone, and under each what it changed.

import { Icon } from '@astryxdesign/core/Icon'
import { type ReactNode, useState } from 'react'
import { timelineLabel } from '../../../app/format.js'
import type { InstanceView } from '../../../client/client.js'
import { type PublishedForm, useEvents } from '../../data/request.js'
import { skipSentence } from '../../lib/conditions.js'
import { usePeople } from '../../lib/session.js'
import { humanize, outcomePast } from '../../lib/words.js'
import { ErrorState, TextSkeleton } from '../../ui/page.js'
import { ChangeRow } from './Changes.js'
import { type AuditEntry, auditOf } from './history.js'
import css from './request.module.css'

const second = (at: number): string =>
  new Date(at).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  })

const whole = (at: number): string =>
  new Date(at).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  })

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

export function Audit(props: {
  readonly id: string
  readonly view: InstanceView
  readonly form: PublishedForm | undefined
  readonly labelOf: (field: string) => string
}): ReactNode {
  const { view } = props
  const { nameOf } = usePeople()
  const events = useEvents(view.instanceId, true)
  if (events.data === undefined) {
    return events.problem === undefined ? (
      <TextSkeleton lines={8} />
    ) : (
      <ErrorState problem={events.problem} what="The audit log" compact />
    )
  }
  const name = (id: string): string => nameOf(id, view.names)
  const zone = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' })
    .formatToParts(Date.now())
    .find((part) => part.type === 'timeZoneName')?.value
  return (
    <div className={css.audit}>
      <p className={css.quiet}>
        {`${events.data.length} events, newest first. Times are in ${zone ?? 'your time zone'}.`}
      </p>
      <ol>
        {[...auditOf(events.data)].reverse().map((entry) => (
          <AuditRow
            key={entry.event.seq}
            entry={entry}
            view={view}
            form={props.form}
            labelOf={props.labelOf}
            nameOf={name}
          />
        ))}
      </ol>
    </div>
  )
}

function AuditRow(props: {
  readonly entry: AuditEntry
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
  const facts: readonly (readonly [string, string | undefined])[] = [
    ['Time', whole(event.at)],
    ['Outcome', outcome === undefined ? undefined : outcomePast(outcome)],
    [
      event.type === 'step.sent-back@1' ? 'Returned to' : 'Assigned to',
      event.type === 'step.sent-back@1'
        ? text(payload.to) && humanize(String(payload.to))
        : (people('holder') ?? people('to')),
    ],
    ['Next step', text(payload.currentStep) && humanize(String(payload.currentStep))],
    ['Comment', words],
    [
      'Skipped',
      skipped.length === 0
        ? undefined
        : skipped
            .map((one) => `${humanize(one.step)}: ${skipSentence(one.condition, fields)}`)
            .join('. '),
    ],
    ['Event', event.type],
    ['Reference', event.operationId],
  ]
  const label = timelineLabel(event.type)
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
            <strong>{event.actor === undefined ? 'CoForms' : nameOf(event.actor)}</strong>
            {` ${label}${step === undefined ? '' : `, ${humanize(step)}`}`}
            {undone ? <span className={css.quiet}> (undone)</span> : null}
          </span>
          <span className={css.quiet}>
            {outcome === undefined ? null : `${outcomePast(outcome)}. `}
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
