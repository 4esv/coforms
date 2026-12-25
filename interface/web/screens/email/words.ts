// Email in words: how a delivery stands, when each template goes out and to
// whom, and what each variable holds. Pure.

import { humanize } from '../../lib/words.js'
import type { State } from '../../ui/status.js'
import type { Mail, MailStatus } from './api.js'

export const MAIL_STATUS: Readonly<Record<MailStatus, State>> = {
  failed: { key: 'failed', label: 'Failed', tone: 'error' },
  queued: { key: 'queued', label: 'Queued', tone: 'accent' },
  sent: { key: 'sent', label: 'Sent', tone: 'success' },
  suppressed: { key: 'suppressed', label: 'Not sent', tone: 'neutral' },
}

export const MAIL_KEYS = Object.keys(MAIL_STATUS) as readonly MailStatus[]

/** What became of an email. Without a mail server nothing waits to go out, whatever the queue says. */
export const statusOfMail = (status: MailStatus, off: boolean): State =>
  off && status === 'queued' ? { ...MAIL_STATUS.suppressed, key: 'queued' } : MAIL_STATUS[status]

/** The ones that did not arrive first, then the newest. */
export const failedFirst = (mails: readonly Mail[]): readonly Mail[] =>
  [...mails].sort(
    (a, b) =>
      Number(b.status === 'failed') - Number(a.status === 'failed') || b.createdAt - a.createdAt
  )

export interface TemplateWords {
  readonly name: string
  readonly when: string
  readonly to: string
}

const TEMPLATES: Readonly<Record<string, TemplateWords>> = {
  'send-assignment': {
    name: 'Request assigned',
    when: 'A request reaches a step',
    to: 'Everyone who can act on the step',
  },
  'send-reassigned': {
    name: 'Request reassigned',
    when: 'Somebody assigns an open step to another person',
    to: 'The person who has it now',
  },
  'send-sent-back': {
    name: 'Request returned',
    when: 'A request is returned for changes',
    to: 'Everyone who can act on the step that it returns to',
  },
  'send-ended': {
    name: 'Request ended by an outcome',
    when: 'An outcome ends the request, as a rejection does',
    to: 'The requester',
  },
  'send-completed': {
    name: 'Request completed',
    when: 'The last step is completed',
    to: 'The requester',
  },
  'send-takeover': {
    name: 'Request taken over',
    when: 'Somebody takes over a claimed request',
    to: 'The person who had it',
  },
  'send-withdrawn-cancelled': {
    name: 'Request withdrawn or cancelled',
    when: 'The requester withdraws a request, or an owner of the form cancels it',
    to: 'Whoever had the open step',
  },
  'send-undone': {
    name: 'Action undone',
    when: 'Somebody undoes an action that others were told about',
    to: 'The people who got the first email',
  },
  'send-reminder': {
    name: 'Reminder',
    when: 'A step waits as long as the form allows without one',
    to: 'The assignees of the step',
  },
  'send-escalation': {
    name: 'Escalation',
    when: 'A step passes its due time',
    to: 'The people that the form names for it',
  },
  'send-unroutable': {
    name: 'Request without an assignee',
    when: 'A step finds nobody who can act',
    to: 'The owners of the form',
  },
  'send-mention': {
    name: 'Mention in a comment',
    when: 'A comment names somebody',
    to: 'The person that it names',
  },
  'send-stand-in-started': {
    name: 'Standing in begins',
    when: 'The absence of a person begins',
    to: 'The person who stands in',
  },
  'send-absence-ended': {
    name: 'Absence over',
    when: 'The absence of a person is over',
    to: 'The person who was away',
  },
  'send-stand-in-gone': {
    name: 'Stand-in left',
    when: 'The person who stands in has no account any more',
    to: 'The person who is away, and the administrators',
  },
}

/** The words of a template, or what the server calls it. */
export const templateWords = (effect: string, label?: string): TemplateWords =>
  TEMPLATES[effect] ?? { name: label ?? humanize(effect.replace(/^send-/, '')), when: '', to: '' }

export const VARIABLES: Readonly<Record<string, readonly [string, string]>> = {
  form: ['Form', 'The title of the form'],
  number: ['Number', 'The number of the request'],
  subject: ['Subject', 'What the request is about, as the reader sees it'],
  starter: ['Requester', 'The name of the person who submitted it'],
  step: ['Step', 'The name of the step'],
  link: ['Link', 'The address of the request'],
  due: ['Due', 'The due time of the step, when it has one'],
  answers: ['Outcomes', 'What the reader can choose'],
  fields: ['Answers', 'The answers that the form includes in emails'],
  actor: ['Person', 'Who did what the email is about'],
  comment: ['Comment', 'What that person wrote'],
  reason: ['Reason', 'What that person gave as the reason'],
  result: ['Result', 'What the request ended as'],
  outcome: ['Outcome', 'What the last person chose'],
  person: ['Person away', 'Who is away'],
  standIn: ['Stand-in', 'Who stands in for them'],
  from: ['First day', 'When the absence began'],
  until: ['Last day', 'Until when the person is away'],
  note: ['Note', 'What the person wrote for the stand-in'],
  requests: ['Requests', 'The requests that the email lists'],
  undone: ['Undone action', 'The action that somebody took back'],
}
export const variableWords = (name: string): readonly [string, string] =>
  VARIABLES[name] ?? [humanize(name), '']
