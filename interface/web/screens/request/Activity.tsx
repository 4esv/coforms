// What happened on a request, newest first (VT-5): the decisions and the words
// that came with them, the messages that went out, and, for who asks, every
// event of the log (S15, I4).

import { Button } from '@astryxdesign/core/Button'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { TextArea } from '@astryxdesign/core/TextArea'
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
import {
  exactTime,
  humanize,
  mailLabel,
  outcomePast,
  refuses,
  returns,
  type Tone,
} from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { MailIcon } from '../../ui/icons.js'
import { ErrorState, TextSkeleton } from '../../ui/page.js'
import { useNow } from '../../ui/status.js'
import { Timeline, type TimelineItem } from '../../ui/timeline.js'
import css from './request.module.css'

/** The events that a summary leaves to the full list. */
const QUIET = new Set([
  'draft.edited@1',
  'step.claimed@1',
  'comment.corrected@1',
  'instance.started@1',
])

const WORDS: Readonly<Record<string, string>> = {
  'instance.started@1': 'started a draft',
  'draft.edited@1': 'edited the draft',
  'instance.submitted@1': 'submitted the request',
  'step.claimed@1': 'claimed',
  'step.completed@1': 'completed',
  'step.decided@1': 'answered',
  'step.sent-back@1': 'returned the request at',
  'step.skipped@1': 'skipped',
  'step.taken-over@1': 'took over',
  'task.released@1': 'released',
  'task.reassigned@1': 'reassigned',
  'timer.fired@1': 'sent a reminder for',
  'instance.withdrawn@1': 'withdrew the request',
  'instance.cancelled@1': 'cancelled the request',
  'instance.undone@1': 'reopened the request',
  'event.undone@1': 'undid an action at',
  'comment.added@1': 'commented',
}

function wordsOf(entry: TimelineEntry, first: string | undefined): string {
  const step = entry.step === undefined ? '' : ` ${humanize(entry.step)}`
  if (entry.type === 'instance.submitted@1' || entry.type.startsWith('comment.')) {
    return WORDS[entry.type] ?? ''
  }
  if (entry.outcome !== undefined && entry.outcome !== 'submit') {
    const past = outcomePast(entry.outcome)
    if (returns(entry.outcome)) return `returned the request at${step}`
    return past.startsWith('Chose')
      ? `${past.toLowerCase()} at${step}`
      : `${past.toLowerCase()}${step}`
  }
  if (entry.type === 'step.completed@1' && entry.step === first) return 'submitted the request'
  return `${WORDS[entry.type] ?? timelineLabel(entry.type)}${step}`
}

function toneOf(entry: TimelineEntry): Tone {
  if (entry.result !== undefined && entry.result !== 'rejected') return 'neutral'
  if (entry.outcome !== undefined) {
    if (refuses(entry.outcome)) return 'error'
    if (returns(entry.outcome)) return 'warning'
    return entry.type === 'step.sent-back@1' ? 'warning' : 'success'
  }
  return entry.type === 'step.sent-back@1' ? 'warning' : 'neutral'
}

export function Activity(props: {
  readonly id: string
  readonly view: InstanceView
  readonly reads: RequestReads
  readonly act: Act['act']
}): ReactNode {
  const { id, view, reads } = props
  const { me } = useSession()
  const { nameOf } = usePeople()
  const now = useNow()
  const [mode, setMode] = useState<'summary' | 'all'>('summary')
  const [changes, setChanges] = useState(false)
  const [undoing, setUndoing] = useState<TimelineEntry | undefined>(undefined)
  const [reason, setReason] = useState('')
  const more = useQuery(changes ? ['request', id, 'timeline', 'changes'] : null, () =>
    readInstanceTimeline(view.instanceId, '1')
  )
  const { timeline, mail } = reads
  const entries = (changes ? more.data : undefined) ?? timeline.data
  if (entries === undefined) {
    return timeline.problem === undefined ? (
      <TextSkeleton lines={6} />
    ) : (
      <ErrorState problem={timeline.problem} what="The activity" compact />
    )
  }
  const names = view.names
  const first = view.tracker[0]?.key
  const undoable =
    view.undoable !== undefined && view.undoable.until > now ? view.undoable.seq : undefined
  if (mode === 'all') {
    return (
      <div className={css.activity} data-timeline-section="">
        <Head mode={mode} onMode={setMode} />
        <CheckboxInput
          label="Include changes to the form"
          value={changes}
          onChange={setChanges}
          data-timeline-changes=""
        />
        <div className={css.events}>
          <table>
            <thead>
              <tr>
                <th scope="col">No.</th>
                <th scope="col">Time</th>
                <th scope="col">Person</th>
                <th scope="col">Event</th>
              </tr>
            </thead>
            <tbody>
              {[...entries].reverse().map((entry) => (
                <tr key={entry.seq} data-timeline-seq={entry.seq} data-timeline-type={entry.type}>
                  <td>{entry.seq}</td>
                  <td>{exactTime(entry.at)}</td>
                  <td>{entry.actor === undefined ? 'CoForms' : nameOf(entry.actor, names)}</td>
                  <td>
                    {entry.type.replace(/@\d+$/, '')}
                    {entry.step === undefined ? null : (
                      <span className={css.quiet}>{` ${humanize(entry.step)}`}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    )
  }
  const events: TimelineItem[] = entries
    .filter((entry) => !QUIET.has(entry.type))
    .map((entry) => ({
      key: entry.seq,
      at: entry.at,
      type: entry.type,
      who:
        entry.actor === undefined
          ? 'CoForms'
          : entry.actor === me.id
            ? 'You'
            : nameOf(entry.actor, names),
      what: wordsOf(entry, first),
      tone: toneOf(entry),
      quote: entry.comment ?? entry.reason,
      undone: entry.undone === true,
      more:
        entry.call !== undefined ? (
          <p className={css.quiet}>{`${entry.call.operation}: ${entry.call.outcome}`}</p>
        ) : entry.seq === undoable ? (
          <Button label="Undo" size="sm" data-undo-action="" onClick={() => setUndoing(entry)} />
        ) : null,
    }))
  const messages: TimelineItem[] = (mail.data ?? []).map((row) => ({
    key: `mail/${row.id}`,
    at: row.sentAt ?? row.createdAt,
    who: 'Email',
    what: `${mailLabel(row.effect)}${row.to === undefined ? '' : ` to ${row.to.includes('@') ? row.to : nameOf(row.to, names)}`}`,
    icon: MailIcon,
    tone: row.status === 'failed' ? 'error' : 'neutral',
    more:
      row.status === 'sent' ? null : <Delivery row={row} id={id} instanceId={view.instanceId} />,
  }))
  const items = [...events, ...messages].sort((a, b) => b.at - a.at)
  return (
    <div className={css.activity} data-timeline-section="">
      <Head mode={mode} onMode={setMode} />
      <Timeline items={items} />
      <ActionDialog
        open={undoing !== undefined}
        title="Undo this action"
        description={
          undoing === undefined
            ? undefined
            : `${humanize(wordsOf(undoing, first))}. The history keeps both.`
        }
        onClose={() => setUndoing(undefined)}
        action={{
          label: 'Undo',
          disabled: reason.trim() === '',
          onAction: () =>
            props.act({
              type: INTENT.undone,
              payload: { eventId: undoing?.seq, reason: reason.trim(), version: view.version },
            }),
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

function Head(props: {
  readonly mode: 'summary' | 'all'
  readonly onMode: (mode: 'summary' | 'all') => void
}): ReactNode {
  return (
    <SegmentedControl
      label="What to list"
      size="sm"
      value={props.mode}
      onChange={(value: string) => props.onMode(value === 'all' ? 'all' : 'summary')}
    >
      <SegmentedControlItem value="summary" label="Summary" />
      <SegmentedControlItem value="all" label="Audit log" />
    </SegmentedControl>
  )
}

const DELIVERY: Readonly<Record<string, string>> = {
  pending: 'Waiting to be sent',
  failed: 'Not delivered',
  suppressed: 'Not sent: demo data',
}

/** A message that did not arrive, and a way to send it again (SE-1). */
function Delivery(props: {
  readonly row: MailRow
  readonly id: string
  readonly instanceId: string
}): ReactNode {
  const { row } = props
  const [refused, setRefused] = useState<string | undefined>(undefined)
  return (
    <p className={css.quiet} data-mail-status={row.status}>
      {DELIVERY[row.status] ?? humanize(row.status)}
      {row.lastError === undefined ? null : `: ${row.lastError}`}{' '}
      {row.status === 'failed' ? (
        <Button
          label="Send again"
          size="sm"
          variant="ghost"
          clickAction={async () => {
            try {
              await resendInstanceMail(props.instanceId, row.id)
              invalidate('request', props.id, 'mail')
            } catch (error: unknown) {
              setRefused(problemOf(error).message)
            }
          }}
        />
      ) : null}
      {refused}
    </p>
  )
}
