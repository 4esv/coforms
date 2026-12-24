// What happened on a request (VT-5): the acts and the words that came with
// them, what changed after a return, every event as an audit log with its
// answers before and after (S15, I4), and the emails with their delivery (SE-1).

import { Button } from '@astryxdesign/core/Button'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { TextArea } from '@astryxdesign/core/TextArea'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useState } from 'react'
import { timelineLabel } from '../../../app/format.js'
import {
  type InstanceView,
  type MailRow,
  readInstanceTimeline,
  resendInstanceMail,
  type TimelineEntry,
} from '../../../client/client.js'
import type { RequestReads } from '../../data/request.js'
import { problemOf } from '../../lib/errors.js'
import { type Act, INTENT } from '../../lib/intents.js'
import { invalidate, useQuery } from '../../lib/query.js'
import { usePeople, useSession } from '../../lib/session.js'
import { count, humanize, refuses, returns, type Tone } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { MailIcon } from '../../ui/icons.js'
import { EmptyState, ErrorState, TextSkeleton } from '../../ui/page.js'
import { useNow, When } from '../../ui/status.js'
import { Timeline, type TimelineItem } from '../../ui/timeline.js'
import { Audit } from './Audit.js'
import { Changes } from './Changes.js'
import type { Revision } from './history.js'
import { stepName } from './names.js'
import css from './request.module.css'
import { eventWords as wordsOf } from './sentences.js'

/** The events that a summary leaves to the audit log. */
const QUIET = new Set([
  'draft.edited@1',
  'step.claimed@1',
  'comment.corrected@1',
  'instance.started@1',
  'step.skipped@1',
])

function toneOf(entry: TimelineEntry): Tone {
  if (entry.result !== undefined && entry.result !== 'rejected') return 'neutral'
  if (entry.outcome !== undefined) {
    if (refuses(entry.outcome)) return 'error'
    if (returns(entry.outcome)) return 'warning'
    return entry.type === 'step.sent-back@1' ? 'warning' : 'success'
  }
  return entry.type === 'step.sent-back@1' ? 'warning' : 'neutral'
}

/** What an email told the person who got it. */
const MAIL: Readonly<Record<string, string>> = {
  'send-assignment': 'Assigned',
  'send-sent-back': 'Returned for changes',
  'send-completed': 'Request completed',
  'send-ended': 'Request ended',
  'send-reminder': 'Reminder',
  'send-escalation': 'Overdue',
  'send-unroutable': 'No assignee',
  'send-takeover': 'Taken over',
  'send-withdrawn-cancelled': 'Withdrawn or cancelled',
  'send-undone': 'Undone',
  'send-mention': 'Mentioned in a comment',
}
const mailWords = (view: InstanceView, row: MailRow): string => {
  const about = MAIL[row.effect] ?? humanize(row.effect.replace(/^send-/, ''))
  return row.step === undefined ? about : `${about}: ${stepName(view, row.step)}`
}

type Mode = 'summary' | 'changes' | 'all' | 'mail'

export function Activity(props: {
  readonly id: string
  readonly view: InstanceView
  readonly reads: RequestReads
  readonly act: Act['act']
  readonly revisions: readonly Revision[]
  readonly labelOf: (field: string) => string
}): ReactNode {
  const { id, view, reads, revisions } = props
  const { me } = useSession()
  const { nameOf } = usePeople()
  const now = useNow()
  const toast = useToast()
  const [mode, setMode] = useState<Mode>(revisions.length > 0 ? 'changes' : 'summary')
  const [undoing, setUndoing] = useState<TimelineEntry | undefined>(undefined)
  const [reason, setReason] = useState('')
  const { timeline, mail } = reads
  const entries = timeline.data
  if (entries === undefined) {
    return timeline.problem === undefined ? (
      <TextSkeleton lines={6} />
    ) : (
      <ErrorState problem={timeline.problem} what="The activity" compact />
    )
  }
  const names = view.names
  const who = (person: string | undefined): string =>
    person === undefined ? 'CoForms' : person === me.id ? 'You' : nameOf(person, names)
  const first = view.tracker[0]?.key
  const undoable =
    view.undoable !== undefined && view.undoable.until > now ? view.undoable.seq : undefined
  const head = (
    <SegmentedControl
      label="What to list"
      size="sm"
      value={mode}
      onChange={(value: string) => setMode(value as Mode)}
    >
      <SegmentedControlItem value="summary" label="Timeline" />
      {revisions.length === 0 ? null : <SegmentedControlItem value="changes" label="Changes" />}
      <SegmentedControlItem value="all" label="Audit log" />
      <SegmentedControlItem value="mail" label="Email" />
    </SegmentedControl>
  )
  if (mode === 'changes') {
    return (
      <div className={css.activity} data-timeline-section="">
        {head}
        <Changes revisions={revisions} view={view} labelOf={props.labelOf} form={reads.form} />
      </div>
    )
  }
  if (mode === 'all') {
    return (
      <div className={css.activity} data-timeline-section="">
        {head}
        <Audit id={id} view={view} form={reads.form} labelOf={props.labelOf} />
        <FormChanges id={view.instanceId} who={who} />
      </div>
    )
  }
  if (mode === 'mail') {
    return (
      <div className={css.activity} data-timeline-section="">
        {head}
        <Emails id={id} view={view} mail={mail} />
      </div>
    )
  }

  const undoLabel = (entry: TimelineEntry): string =>
    entry.outcome === undefined
      ? 'Undo'
      : refuses(entry.outcome)
        ? 'Undo rejection'
        : entry.outcome === 'approve'
          ? 'Undo approval'
          : 'Undo'
  const events: TimelineItem[] = entries
    .filter((entry) => !QUIET.has(entry.type))
    .map((entry) => {
      const timer = entry.type === 'timer.fired@1'
      return {
        key: entry.seq,
        at: entry.at,
        type: entry.type,
        who: timer ? 'Reminder' : who(entry.actor),
        what: timer
          ? `sent${entry.step === undefined ? '' : ` for ${stepName(view, entry.step)}`}`
          : wordsOf(entry, first, (key) => stepName(view, key)),
        tone: toneOf(entry),
        quote: entry.comment ?? entry.reason,
        undone: entry.undone === true,
        more:
          entry.call !== undefined ? (
            <p className={css.quiet}>{`${entry.call.operation}: ${entry.call.outcome}`}</p>
          ) : entry.seq === undoable ? (
            <span className={css.undo}>
              <Button
                label={undoLabel(entry)}
                size="sm"
                data-undo-action=""
                onClick={() => {
                  setReason('')
                  setUndoing(entry)
                }}
              />
            </span>
          ) : null,
      }
    })
  // The emails of one minute are one line; each stands under Email.
  const sent = new Map<number, MailRow[]>()
  for (const row of mail.data ?? []) {
    const minute = Math.floor((row.sentAt ?? row.createdAt) / 60_000)
    sent.set(minute, [...(sent.get(minute) ?? []), row])
  }
  const messages: TimelineItem[] = [...sent.values()].map((rows) => {
    const [row] = rows as [MailRow]
    const failed = rows.filter((one) => one.status === 'failed').length
    return {
      key: `mail/${row.id}`,
      at: row.sentAt ?? row.createdAt,
      who: rows.length === 1 ? 'Email' : count(rows.length, 'email'),
      what:
        rows.length === 1
          ? `to ${recipient(row, (person) => nameOf(person, names))}. ${mailWords(view, row)}`
          : `to ${[...new Set(rows.map((one) => recipient(one, (person) => nameOf(person, names))))].join(', ')}`,
      icon: MailIcon,
      tone: failed > 0 ? ('error' as const) : ('neutral' as const),
      more:
        failed === 0 ? null : (
          <span className={css.undo}>
            <Button
              label={`${count(failed, 'email')} not delivered`}
              size="sm"
              variant="ghost"
              onClick={() => setMode('mail')}
            />
          </span>
        ),
    }
  })
  const items = [...events, ...messages].sort((a, b) => b.at - a.at)
  return (
    <div className={css.activity} data-timeline-section="">
      {head}
      <Timeline items={items} />
      <ActionDialog
        open={undoing !== undefined}
        title={undoing === undefined ? 'Undo' : undoLabel(undoing)}
        description={
          undoing === undefined
            ? undefined
            : `${who(undoing.actor)} ${wordsOf(undoing, first, (key) => stepName(view, key))}. The request goes back to that step, and the history keeps both.`
        }
        onClose={() => setUndoing(undefined)}
        action={{
          label: undoing === undefined ? 'Undo' : undoLabel(undoing),
          disabled: reason.trim() === '',
          onAction: async () => {
            const refused = await props.act({
              type: INTENT.undone,
              payload: { eventId: undoing?.seq, reason: reason.trim(), version: view.version },
            })
            if (refused === undefined) toast({ body: `${view.number}: undone` })
            return refused
          },
        }}
      >
        <TextArea
          label="Reason"
          isRequired
          rows={3}
          value={reason}
          onChange={setReason}
          data-undo-reason=""
        />
      </ActionDialog>
    </div>
  )
}

const recipient = (row: MailRow, nameOf: (id: string) => string): string =>
  row.to === undefined ? 'nobody' : row.to.includes('@') ? row.to : nameOf(row.to)

/** The changes to the form while the request ran, for who may read them (VT-5, I8). */
function FormChanges(props: {
  readonly id: string
  readonly who: (person: string | undefined) => string
}): ReactNode {
  const [open, setOpen] = useState(false)
  const read = useQuery(open ? ['request', props.id, 'timeline', 'changes'] : null, () =>
    readInstanceTimeline(props.id, '1')
  )
  const changes = (read.data ?? []).filter((entry) => entry.type.startsWith('config.'))
  return (
    <div className={css.formChanges}>
      <CheckboxInput
        label="Include changes to the form"
        value={open}
        onChange={setOpen}
        data-timeline-changes=""
      />
      {!open ? null : read.problem !== undefined ? (
        <p className={css.quiet}>{read.problem.message}</p>
      ) : read.data === undefined ? (
        <TextSkeleton lines={2} />
      ) : changes.length === 0 ? (
        <p className={css.quiet}>The form did not change.</p>
      ) : (
        <ul className={css.lines}>
          {changes.map((entry) => (
            <li key={entry.seq} data-timeline-seq={entry.seq} data-timeline-type={entry.type}>
              <span>{`${props.who(entry.actor)} ${timelineLabel(entry.type)}`}</span>
              <When at={entry.at} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const DELIVERY: Readonly<Record<string, string>> = {
  sent: 'Delivered',
  pending: 'Waiting to be sent',
  failed: 'Not delivered',
}

/** Every email of the request, with its delivery and a way to send a failed one again (SE-1). */
function Emails(props: {
  readonly id: string
  readonly view: InstanceView
  readonly mail: RequestReads['mail']
}): ReactNode {
  const { mail, view } = props
  const { nameOf } = usePeople()
  if (mail.data === undefined) {
    return mail.problem === undefined ? (
      <TextSkeleton lines={4} />
    ) : (
      <ErrorState problem={mail.problem} what="The emails" compact />
    )
  }
  if (mail.data.length === 0) return <EmptyState compact title="No emails" />
  const rows = [...mail.data].sort((a, b) => b.createdAt - a.createdAt)
  const held = rows.filter((row) => row.status === 'suppressed').length
  return (
    <div>
      {held === 0 ? null : (
        <p
          className={css.quiet}
        >{`${count(held, 'email')} not sent, because sending is off here.`}</p>
      )}
      <ul className={css.lines} data-mails="">
        {rows.map((row) => (
          <li key={row.id} data-mail={row.id} data-mail-status={row.status}>
            <div>
              <span>{recipient(row, (person) => nameOf(person, view.names))}</span>
              <span className={css.quiet}>{mailWords(view, row)}</span>
              {row.lastError === undefined ? null : (
                <span className={css.failed}>{row.lastError}</span>
              )}
            </div>
            <div className={css.lineEnd}>
              <When at={row.sentAt ?? row.createdAt} />
              {row.status === 'suppressed' ? null : (
                <span className={row.status === 'failed' ? css.failed : css.quiet}>
                  {DELIVERY[row.status] ?? humanize(row.status)}
                </span>
              )}
              {row.status === 'failed' ? <Resend row={row} id={props.id} view={view} /> : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Resend(props: {
  readonly row: MailRow
  readonly id: string
  readonly view: InstanceView
}): ReactNode {
  const [refused, setRefused] = useState<string | undefined>(undefined)
  return (
    <>
      <Button
        label="Send again"
        size="sm"
        data-resend={props.row.id}
        clickAction={async () => {
          try {
            await resendInstanceMail(props.view.instanceId, props.row.id)
            invalidate('request', props.id, 'mail')
          } catch (error: unknown) {
            setRefused(problemOf(error).message)
          }
        }}
      />
      {refused === undefined ? null : <span className={css.failed}>{refused}</span>}
    </>
  )
}
