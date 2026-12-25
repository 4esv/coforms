// Issue #269, SE-2, I6: the emails that the product sends, each with the
// variables it fills in and a preview, so that an administrator reads what a
// message says before one goes out. The samples are of an invented university,
// the one of the demo. The catalog is a pure function of the installation (I6).

import { COMPLETED_NOTIFICATION, ENDED_NOTIFICATION } from '../engine/action.js'
import { MENTION_EMAIL } from '../engine/comments.js'
import { ABSENCE_OVER, STAND_IN_GONE, STAND_IN_STARTED } from '../engine/period.js'
import { ESCALATION_EMAIL, REMINDER_EMAIL } from '../engine/reminders.js'
import { UNROUTABLE_ALERT } from '../engine/routing.js'
import { SENT_BACK_NOTIFICATION } from '../engine/sendBack.js'
import { ASSIGNMENT_EMAIL } from '../engine/submission.js'
import { TAKEOVER_NOTIFICATION } from '../engine/takeover.js'
import { REJECTED } from '../engine/transitions.js'
import { TASK_REASSIGNED, UNDO_NOTIFICATION } from '../engine/undo.js'
import { WITHDRAW_CANCEL_NOTIFICATION } from '../engine/withdraw.js'
import { type MailEntry, type MailFacts, type MailSite, renderMail } from './message.js'

/** One email template with its variables and a preview rendered from a sample (SE-2). */
export type MailTemplate = {
  readonly effect: string
  readonly label: string
  readonly variables: readonly string[]
  readonly preview: { readonly subject: string; readonly text: string; readonly html: string }
}

type Sample = Pick<MailEntry, 'effect' | 'eventType'> & {
  /** The key of the entry, when it is one of two for the same effect. */
  readonly key?: string
  readonly label: string
  readonly variables: readonly string[]
  readonly payload?: MailEntry['payload']
  readonly facts: MailFacts
}

const ABOUT = ['number', 'subject', 'form', 'starter', 'link']
const TASK = [...ABOUT, 'step', 'due', 'answers', 'fields']

/** A fixed time for the previews, so that two reads agree (I6): 24 December 2026, 10:12 in New York. */
const NOW = Date.UTC(2026, 11, 24, 15, 12)
const DUE = Date.UTC(2027, 0, 4, 22)

const position: MailFacts = {
  number: 'REQ-1323',
  subject: 'New position: Records Specialist',
  form: 'Position request',
  starter: 'Steven Cho',
}
const purchase: MailFacts = {
  number: 'REQ-1307',
  subject: 'Purchase: Confocal microscope service contract',
  form: 'Purchase requisition',
  starter: 'Monica Alvarez',
}
/** What the forms of the demo send along (`emailFields`). */
const HIRES: MailFacts['answers'] = [['Department', 'Registrar']]
const BUYS: MailFacts['answers'] = [
  ['Total', '$48,600.00'],
  ['Department', 'Chemistry'],
]
const approve = ['approve', 'reject', 'send_back']

const SAMPLES: readonly Sample[] = [
  {
    effect: ASSIGNMENT_EMAIL,
    label: 'Request assigned',
    variables: TASK,
    facts: { ...position, step: 'Position control', dueAt: DUE, outcomes: approve, answers: HIRES },
  },
  {
    effect: ASSIGNMENT_EMAIL,
    key: 'send-reassigned',
    eventType: TASK_REASSIGNED,
    label: 'Request reassigned',
    variables: [...TASK, 'fields', 'actor', 'reason'],
    facts: {
      ...purchase,
      step: 'Procurement',
      dueAt: DUE,
      outcomes: approve,
      answers: BUYS,
      actor: 'Angela Whitfield',
      reason: 'James is out until January 6 and the vendor holds the price until the 8th.',
    },
  },
  {
    effect: SENT_BACK_NOTIFICATION,
    label: 'Request returned for changes',
    variables: [...ABOUT, 'step', 'actor', 'comment', 'due'],
    payload: {
      comment: 'The quotation has expired. Attach the current one and correct the total.',
    },
    facts: {
      ...purchase,
      own: true,
      from: 'Procurement',
      actor: 'James Caldwell',
      dueAt: DUE,
    },
  },
  {
    effect: ENDED_NOTIFICATION,
    label: 'Request rejected or ended',
    variables: ['number', 'subject', 'form', 'link', 'step', 'actor', 'result', 'comment'],
    payload: {
      result: REJECTED,
      outcome: 'reject',
      comment: 'The department has no budget for this in the fiscal year. Submit it again in July.',
    },
    facts: { ...purchase, own: true, step: 'Finance', actor: 'Robert Lindqvist' },
  },
  {
    effect: COMPLETED_NOTIFICATION,
    label: 'Request completed',
    variables: ['number', 'subject', 'form', 'link', 'step', 'actor', 'outcome', 'comment'],
    payload: { outcome: 'approve', comment: 'Purchase order PO-20418 went to the vendor.' },
    facts: { ...purchase, own: true, step: 'Purchase order', actor: 'Nadia Rahman' },
  },
  {
    effect: TAKEOVER_NOTIFICATION,
    label: 'Request taken over',
    variables: [...ABOUT, 'step', 'actor', 'reason'],
    payload: { reason: 'You are away this week and the vendor waits for an answer.' },
    facts: { ...purchase, step: 'Procurement', actor: 'Nadia Rahman' },
  },
  {
    effect: WITHDRAW_CANCEL_NOTIFICATION,
    label: 'Request withdrawn or cancelled',
    variables: [...ABOUT, 'step', 'actor', 'reason'],
    payload: { reason: 'The position is filled from inside the department.' },
    facts: {
      ...position,
      step: 'Position control',
      actor: 'Steven Cho',
      closed: 'withdrawn',
    },
  },
  {
    effect: UNDO_NOTIFICATION,
    label: 'Action undone',
    variables: [...ABOUT, 'actor', 'reason', 'undone'],
    payload: { reason: 'I approved the wrong request.' },
    facts: { ...purchase, actor: 'Robert Lindqvist', undone: 'Approved at Finance' },
  },
  {
    effect: REMINDER_EMAIL,
    label: 'Reminder',
    variables: TASK,
    facts: { ...position, step: 'Position control', dueAt: DUE, outcomes: approve, answers: HIRES },
  },
  {
    effect: ESCALATION_EMAIL,
    label: 'Request overdue',
    variables: TASK,
    facts: {
      ...position,
      step: 'Position control',
      dueAt: NOW - 3 * 3_600_000,
      outcomes: approve,
      answers: HIRES,
    },
  },
  {
    effect: UNROUTABLE_ALERT,
    label: 'Request without an assignee',
    variables: [...ABOUT, 'step'],
    facts: { ...position, step: 'Classification' },
  },
  {
    effect: MENTION_EMAIL,
    label: 'Mention in a comment',
    variables: [...ABOUT, 'actor', 'comment'],
    payload: { comment: '@Steven Cho is the grade 7 or 8? The budget line allows both.' },
    facts: { ...position, own: true, actor: 'Rebecca Stein' },
  },
  {
    effect: STAND_IN_STARTED,
    label: 'Stand-in for a person who is away',
    variables: ['person', 'until', 'note', 'requests', 'link'],
    facts: {
      person: 'James Caldwell',
      awayUntil: Date.UTC(2027, 0, 6, 17),
      reason: 'The microscope contract cannot wait for me. Everything else can.',
      requests: [
        ['REQ-1307', 'Purchase: Confocal microscope service contract, Procurement, due Jan 4'],
        ['REQ-1318', 'Purchase: Replacement freezer, Procurement'],
      ],
    },
  },
  {
    effect: ABSENCE_OVER,
    label: 'Absence over',
    variables: ['standIn', 'from', 'until', 'requests', 'link'],
    facts: {
      standIn: 'Nadia Rahman',
      awayFrom: Date.UTC(2026, 11, 14, 17),
      awayUntil: Date.UTC(2026, 11, 23, 17),
      requests: [
        ['REQ-1291', 'Purchase: Lab chairs, Approved at Procurement'],
        ['REQ-1296', 'Purchase: Conference booth, Returned for changes at Procurement'],
      ],
    },
  },
  {
    effect: STAND_IN_GONE,
    label: 'Stand-in left',
    variables: ['standIn', 'until', 'link'],
    payload: { to: 'reader', person: 'reader' },
    facts: { standIn: 'Nadia Rahman', awayUntil: Date.UTC(2027, 0, 6, 17) },
  },
]

/** What each message is called in a list of deliveries. */
export const MAIL_LABELS: ReadonlyMap<string, string> = new Map(
  SAMPLES.filter(({ key }) => key === undefined).map(({ effect, label }) => [effect, label])
)

/** The catalog of the emails (#269). A person who reads it sees no value of a real request. */
export function templateCatalog(site: Omit<MailSite, 'now'>): readonly MailTemplate[] {
  return SAMPLES.map(({ effect, eventType, key, label, variables, payload = {}, facts }) => {
    const { subject, text, html } = renderMail(
      {
        id: 'sample',
        effect,
        ...(eventType === undefined ? {} : { eventType }),
        recipient: 'reader@example.edu',
        instanceId: 'sample',
        payload,
        facts,
      },
      { ...site, now: NOW }
    )
    return { effect: key ?? effect, label, variables, preview: { subject, text, html } }
  })
}
