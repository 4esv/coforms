// Issue #290, S15, S16, VT-5, I4, SE-1, A4: what happened, in the order of
// the log, and the messages that went out. Both are closed on a phone, where
// the task comes first.

import {
  type InstanceView,
  readInstanceTimeline,
  resendInstanceMail,
  type TimelineEntry,
} from '../../client/client.js'
import { dayLabel, humanize, mailLabel, nameOf, reasonOf } from '../format.js'
import { timelineList } from '../timeline.js'
import { button, type Child, field, h } from '../ui.js'
import type { Desk, Facts } from './desk.js'

const EVENT_UNDONE = 'event.undone@1'
const TIMER_FIRED = 'timer.fired@1'

/** The mail states that need better words than their own (SE-1). */
const MAIL_WORDS: Readonly<Record<string, string>> = {
  pending: 'Waiting to go out',
  suppressed: 'Not sent: it was undone, or this record is a demo',
}

export const wide = (): boolean => globalThis.matchMedia?.('(min-width: 900px)').matches ?? true

/** One further part of the page: closed on a phone, open where there is room for it. */
export function part(
  name: string,
  label: string,
  dataset: Readonly<Record<string, string>>,
  open: boolean,
  ...children: Child[]
): HTMLElement {
  return h(
    'details',
    { class: 'more-part', open, dataset: { part: name, ...dataset } },
    h('summary', null, h('h2', null, label)),
    children
  )
}

/** The log of the submission (S15, VT-5, I4), with Undo at the action it names (S16). */
export function log(desk: Desk, facts: Facts): HTMLElement {
  const { view, names } = facts
  const { ctx, id } = desk
  const now = ctx.now()
  const undoable =
    view.undoable !== undefined && view.undoable.until > now ? view.undoable : undefined
  const list = h('div')
  const status = h('p', { class: 'timeline-status', dataset: { timelineStatus: '' } })
  const undoCount = h(
    'span',
    { class: 'undo-count', hidden: true, dataset: { undoCount: '' } },
    '0'
  )
  const show = (entries: readonly TimelineEntry[]): void => {
    list.replaceChildren(
      timelineList({
        entries,
        now,
        names,
        withoutComments: true,
        // The log names a timer and not its kind; the tracker holds which one
        // was the escalation (S12, SE-4).
        say: (entry) =>
          view.tracker.some((step) => step.escalatedAt === entry.at && step.key === entry.step) &&
          entry.type === TIMER_FIRED
            ? 'escalated'
            : undefined,
        control: (entry) =>
          undoable !== undefined && entry.seq === undoable.seq
            ? undoForm(desk, view, entry.seq)
            : undefined,
      })
    )
    undoCount.textContent = String(
      undoable !== undefined && entries.some((entry) => entry.seq === undoable.seq) ? 1 : 0
    )
  }
  if (facts.entriesRefused === undefined) show(facts.entries)
  else status.textContent = facts.entriesRefused
  // The toggle reads again with the flow's configuration changes when the
  // server lets this reader see them; a refusal leaves the list in place.
  const toggle = h('input', {
    type: 'checkbox',
    dataset: { timelineChanges: '' },
    onChange: () => {
      status.textContent = ''
      readInstanceTimeline(id, toggle.checked ? '1' : undefined, ctx.actor)
        .then(show)
        .catch((error: unknown) => {
          status.textContent = reasonOf(error)
        })
    },
  })
  return part(
    'history',
    'History',
    { timelineSection: '' },
    wide(),
    h('label', { class: 'timeline-toggle' }, toggle, 'Include configuration changes'),
    undoCount,
    status,
    list
  )
}

/** Undo of one entry with a reason (S16, WF-5, D6). */
function undoForm(desk: Desk, view: InstanceView, eventId: number): HTMLElement {
  const reason = h('textarea', {
    name: 'undo-reason',
    required: true,
    rows: 1,
    dataset: { undoReason: '' },
  })
  const status = h('p', { class: 'status' })
  return h(
    'form',
    {
      class: 'undo-form',
      dataset: { undoForm: String(eventId) },
      onSubmit: (event) => event.preventDefault(),
    },
    field({ label: 'Reason for the undo', control: reason }),
    button({
      label: 'Undo',
      icon: 'undo',
      dataset: { undoAction: '' },
      onClick: () => {
        const why = reason.value.trim()
        if (why === '') {
          status.textContent = 'An undo needs a reason.'
          return
        }
        void desk.act({
          intents: [
            { type: EVENT_UNDONE, payload: { eventId, reason: why, version: view.version } },
          ],
          said: () => 'Undone',
          fail: (error) => {
            status.textContent = reasonOf(error)
          },
        })
      },
    }),
    status
  )
}

/** The messages and what became of them (SE-1, A4); a flow owner sends one again. */
export function messages(desk: Desk, facts: Facts): HTMLElement | null {
  const { view, mail, names } = facts
  if (mail.length === 0) return null
  const now = desk.ctx.now()
  return part(
    'messages',
    'Messages',
    { mail: '' },
    // Mail that never left says nothing new.
    wide() && mail.some((row) => row.status !== 'suppressed'),
    h(
      'ul',
      { class: 'mail' },
      mail.map((row) => {
        const words =
          row.status === 'sent' && row.sentAt !== undefined
            ? `Sent ${dayLabel(row.sentAt, now)}`
            : row.status === 'failed'
              ? `Failed after ${row.attempts} attempt${row.attempts === 1 ? '' : 's'}${row.lastError === undefined ? '' : `: ${row.lastError}`}`
              : (MAIL_WORDS[row.status] ?? humanize(row.status))
        const state = h('span', { class: `mail-status mail-${row.status}` }, words)
        const resend = button({
          label: 'Send again',
          icon: 'send',
          iconOnly: true,
          kind: 'quiet',
          dataset: { mailResend: '' },
          onClick: () => {
            resend.disabled = true
            void resendInstanceMail(desk.id, row.id)
              .then(() => desk.render('Message queued again'))
              .catch((error: unknown) => {
                resend.disabled = false
                state.textContent = reasonOf(error)
              })
          },
        })
        return h(
          'li',
          { dataset: { mailRow: row.id, mailStatus: row.status } },
          h(
            'span',
            { class: 'mail-what' },
            h(
              'span',
              null,
              mailLabel(row.effect),
              row.to === undefined
                ? null
                : h('span', { class: 'muted' }, ` to ${nameOf(row.to, names)}`)
            ),
            state
          ),
          view.canReassign ? resend : null
        )
      })
    )
  )
}
