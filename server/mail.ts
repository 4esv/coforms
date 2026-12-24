// Issue #240, SE-1, SE-2, I3, I13, ADR 0003: the mail transport and the
// templates of the outbox. The worker is the only caller: it renders one
// message per outbox row from the row's own payload (recipient, step, reason,
// comment), the facts that name the submission (its form, its number, who
// started it, the due time, what the step may answer) and the flow/instance
// link, so a template never reads a form value and never leaks a restricted
// value. The templates are deterministic (I6); the only variable outside the
// row and its facts is the public URL that `coforms init` wrote.
//
// A missing SMTP URL is not an error (SE-1): the worker reports the queued
// work and sends nothing, so a small installation runs without a mail server.
// A configured URL is a real SMTP transport (Mailpit in dev and CI, the
// installation's server in production); there is no fake sink in this path.

import { createTransport, type Transporter } from 'nodemailer'
import { COMPLETED_NOTIFICATION, ENDED_NOTIFICATION } from '../engine/action.js'
import { submissionNumber } from '../engine/board.js'
import { MENTION_EMAIL } from '../engine/comments.js'
import { keyWords, outcomeName } from '../engine/labels.js'
import { ESCALATION_EMAIL, REMINDER_EMAIL } from '../engine/reminders.js'
import { UNROUTABLE_ALERT } from '../engine/routing.js'
import { SENT_BACK_NOTIFICATION } from '../engine/sendBack.js'
import { ASSIGNMENT_EMAIL } from '../engine/submission.js'
import { TAKEOVER_NOTIFICATION } from '../engine/takeover.js'
import { REJECTED } from '../engine/transitions.js'
import { UNDO_NOTIFICATION } from '../engine/undo.js'
import { WITHDRAW_CANCEL_NOTIFICATION } from '../engine/withdraw.js'
import type { Config } from './config.js'

/** One outbox row as the worker reads it (SE-1, SE-2). */
export type MailEntry = {
  readonly id: string
  readonly effect: string
  readonly payload: Readonly<Record<string, unknown>>
  /**
   * The recipient's email address, resolved from the `principals` projection
   * (ADR 0012). The engine records a principal id in the payload, never a
   * mutable address; the worker resolves it at send time.
   */
  readonly recipient?: string
  readonly instanceId?: string
  readonly flowSlug?: string
  /** What the projections say about the submission; the worker reads it at send time. */
  readonly facts?: MailFacts
}

/** What a message says about its submission (SE-2): names, a time and answers, never a form value. */
export type MailFacts = {
  /** The number of the submission (ADR 0026). */
  readonly number?: string
  /** The title of the form. */
  readonly form?: string
  /** The display name of the person who started the submission (ID-4). */
  readonly starter?: string
  /** The display name of the person whose action sent the message (ID-4). */
  readonly actor?: string
  /** Whether the submission was withdrawn or cancelled (WF-4, WF-5). */
  readonly closed?: 'withdrawn' | 'cancelled'
  /** When the step of the message is due (SE-4). */
  readonly dueAt?: number
  /** What the step may answer (WF-2). */
  readonly outcomes?: readonly string[]
  /** What the form calls the step and its outcomes (ADR 0032). */
  readonly step?: string
  readonly outcomeLabels?: Readonly<Record<string, string>>
}

/** One rendered email: the subject and the two bodies that the transport sends. */
export type RenderedMail = {
  readonly to: string
  readonly subject: string
  readonly text: string
  readonly html: string
}

/** The one SMTP transport of a worker, and the way to close it (SE-1). */
export type Mailer = {
  readonly send: (entry: MailEntry) => Promise<void>
  readonly verify: () => Promise<void>
  readonly close: () => void
}

/**
 * Create the worker's SMTP transport, or undefined when the configuration has
 * no SMTP URL (SE-1). One transport lives for the life of the worker.
 */
export function createMailer(config: Config): Mailer | undefined {
  const smtpUrl = config.mail.smtpUrl.trim()
  if (smtpUrl === '') return undefined
  const transport: Transporter = createTransport(smtpUrl)
  return {
    send: async (entry) => {
      const rendered = renderMail(entry, config.publicUrl)
      await transport.sendMail({
        from: config.mail.from,
        to: rendered.to,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      })
    },
    verify: async () => {
      await transport.verify()
    },
    close: () => {
      transport.close()
    },
  }
}

/**
 * Render one outbox row into an email (SE-2): what happened, the few facts that
 * help the reader decide, and one link. It carries no form value. The HTML body
 * escapes every value.
 */
export function renderMail(entry: MailEntry, publicUrl: string): RenderedMail {
  const to = textOf(entry.recipient)
  if (to === undefined) {
    throw new Error(`mail: ${entry.effect} has no email address for its recipient`)
  }
  const link = linkOf(entry, publicUrl)
  const { subject, lead, quote, facts } = messageOf(entry)
  const action =
    entry.instanceId === undefined
      ? 'Open CoForms'
      : `Open ${numberOf(entry.instanceId, entry.facts)}`
  const rows = facts.map(([label, value]) => `${label}: ${value}`)
  return {
    to,
    subject,
    text: [
      lead,
      ...(quote === undefined ? [] : ['', ...quote.split('\n').map((line) => `> ${line}`)]),
      ...(rows.length === 0 ? [] : ['', ...rows]),
      '',
      `${action}: ${link}`,
    ].join('\n'),
    html: [
      '<!doctype html><html><body style="font:16px/1.5 system-ui,sans-serif;max-width:560px">',
      `<p>${escapeHtml(lead)}</p>`,
      quote === undefined
        ? ''
        : `<blockquote style="margin:0 0 16px;padding-left:12px;border-left:3px solid #9aa0ab;white-space:pre-line">${escapeHtml(quote)}</blockquote>`,
      facts.length === 0
        ? ''
        : `<table style="border-collapse:collapse">${facts
            .map(
              ([label, value]) =>
                `<tr><td style="padding:2px 16px 2px 0;opacity:.7">${escapeHtml(label)}</td><td>${escapeHtml(value)}</td></tr>`
            )
            .join('')}</table>`,
      `<p style="margin-top:20px"><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 16px;color:#fff;background:#1f4fd8;border-radius:6px;text-decoration:none">${escapeHtml(action)}</a></p>`,
      '</body></html>',
    ].join(''),
  }
}

/**
 * Check the configured SMTP connection for `coforms doctor` (DE-5, SE-1). A
 * missing SMTP URL is a passing, optional check: the worker leaves the outbox
 * queued and sends nothing.
 */
export async function checkMail(config: Config): Promise<{ ok: boolean; detail: string }> {
  const smtpUrl = config.mail.smtpUrl.trim()
  if (smtpUrl === '') {
    return { ok: true, detail: 'not configured; the worker leaves the outbox queued' }
  }
  const mailer = createMailer(config)
  if (mailer === undefined) return { ok: true, detail: 'not configured' }
  try {
    await mailer.verify()
    return { ok: true, detail: `${redactUrl(smtpUrl)} as ${config.mail.from}` }
  } catch (error) {
    return { ok: false, detail: errorText(error) }
  } finally {
    mailer.close()
  }
}

/** What one message says before its link: the subject, one sentence, words of a person, and facts. */
type Message = {
  readonly subject: string
  readonly lead: string
  readonly quote?: string
  readonly facts: readonly (readonly [label: string, value: string])[]
}

/**
 * The message of one connector operation (SE-2). The event types that SE-2
 * names each have a template; an unknown operation gets a generic notification
 * that carries no payload value.
 */
function messageOf(entry: MailEntry): Message {
  const { facts = {}, payload } = entry
  const step = textOf(payload.step)
  const stepName = step === undefined ? undefined : (facts.step ?? keyWords(step))
  const form = facts.form ?? (entry.flowSlug === undefined ? undefined : keyWords(entry.flowSlug))
  const what = form ?? 'A submission'
  // "Travel request from Arjun Pillai (Manager)": the form, the person, the step.
  const about = `${what}${facts.starter === undefined ? '' : ` from ${facts.starter}`}`
  const place = `${about}${stepName === undefined ? '' : ` (${stepName})`}`
  const which =
    entry.instanceId === undefined
      ? what
      : `${form ?? 'Submission'} ${numberOf(entry.instanceId, facts)}`
  const at = stepName === undefined ? '' : ` at the ${stepName} step`
  const actor = facts.actor ?? 'Somebody'
  const from: Message['facts'] = facts.starter === undefined ? [] : [['From', facts.starter]]
  const due: Message['facts'] = facts.dueAt === undefined ? [] : [['Due', dayAndTime(facts.dueAt)]]
  const answers = (facts.outcomes ?? [])
    .filter((outcome) => outcome !== 'submit')
    .map((outcome) => outcomeName({ key: '', outcomeLabels: facts.outcomeLabels ?? {} }, outcome))
  const answer: Message['facts'] = answers.length === 0 ? [] : [['Your answer', listed(answers)]]
  const quoted = (key: string): Pick<Message, 'quote'> => {
    const value = textOf(payload[key])
    return value === undefined ? {} : { quote: value }
  }
  switch (entry.effect) {
    case ASSIGNMENT_EMAIL:
      return {
        subject: `Your turn: ${place}`,
        lead: `${which} waits for you${at}.`,
        facts: [...from, ...due, ...answer],
      }
    case SENT_BACK_NOTIFICATION:
      return {
        subject: `Sent back to you: ${place}`,
        lead: `${actor} sent ${which} back to you${at}.`,
        ...quoted('comment'),
        facts: due,
      }
    case ENDED_NOTIFICATION: {
      const result = textOf(payload.result) ?? 'done'
      const how = result === REJECTED ? 'was rejected' : `ended: ${keyWords(result).toLowerCase()}`
      return {
        subject: `Your request ${how}: ${what}`,
        lead:
          result === REJECTED
            ? `${actor} rejected ${which}${at}.`
            : `${actor} ended ${which}${at}. The result: ${keyWords(result).toLowerCase()}.`,
        ...quoted('comment'),
        facts: [],
      }
    }
    case COMPLETED_NOTIFICATION: {
      const last = stepName === undefined ? 'the last step' : `the last step, ${stepName}`
      const outcome = textOf(payload.outcome)
      const said =
        outcome === undefined || outcome === 'submit'
          ? undefined
          : outcomeName({ key: '', outcomeLabels: facts.outcomeLabels ?? {} }, outcome)
      return {
        subject: `Your request is complete: ${what}`,
        lead:
          facts.actor === undefined
            ? `${which} is complete. It passed ${last}.`
            : `${which} is complete. ${facts.actor} finished ${last}.`,
        ...quoted('comment'),
        facts: said === undefined ? [] : [['Answer', said]],
      }
    }
    case TAKEOVER_NOTIFICATION:
      return {
        subject: `Taken over: ${place}`,
        lead: `${actor} took over ${which} from you${at}. You have nothing left to do on it.`,
        ...quoted('reason'),
        facts: from,
      }
    case WITHDRAW_CANCEL_NOTIFICATION: {
      const how = facts.closed ?? 'withdrawn or cancelled'
      return {
        subject: `${keyWords(how)}: ${place}`,
        lead:
          facts.actor === undefined
            ? `${which} was ${how}${at}. You have nothing left to do on it.`
            : `${actor} ${facts.closed === undefined ? 'withdrew or cancelled' : facts.closed === 'withdrawn' ? 'withdrew' : 'cancelled'} ${which}${at}. You have nothing left to do on it.`,
        ...quoted('reason'),
        facts: from,
      }
    }
    case UNDO_NOTIFICATION:
      return {
        subject: `Undone: ${place}`,
        lead: `${actor} undid an action on ${which} that you got a message about.`,
        ...quoted('reason'),
        facts: from,
      }
    case MENTION_EMAIL:
      return {
        subject: `${actor} named you: ${about}`,
        lead: `${actor} named you in a comment on ${which}.`,
        ...quoted('comment'),
        facts: from,
      }
    case REMINDER_EMAIL:
      return {
        subject: `Reminder: ${place}`,
        lead:
          facts.actor === undefined
            ? `${which} still waits for you${at}.`
            : `${facts.actor} asks you to look at ${which}, which waits for you${at}.`,
        ...quoted('comment'),
        facts: [...from, ...due, ...answer],
      }
    case ESCALATION_EMAIL:
      return {
        subject: `Past its deadline: ${place}`,
        lead: `${which} reached its deadline${at} and is not finished.`,
        facts: [...from, ...due, ...answer],
      }
    case UNROUTABLE_ALERT:
      return {
        subject: `Nobody can act: ${place}`,
        lead: `${which} reached nobody, or too few people,${at}. It waits in the Unroutable queue. Open it and choose who acts on it.`,
        facts: from,
      }
    default:
      return {
        subject: `Notification: ${place}`,
        lead: `CoForms recorded the notification ${entry.effect} for you.`,
        facts: [],
      }
  }
}

/** "Approve", "Approve or Reject", "Approve, Reject or Send back". */
function listed(items: readonly string[]): string {
  return items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`
}

/** The number that the interface prints for a submission (VT-7). */
function numberOf(instanceId: string, facts: MailFacts = {}): string {
  return facts.number ?? `No. ${submissionNumber(instanceId)}`
}

/** A time for a reader whose time zone the server does not know, so it says its own. */
function dayAndTime(at: number): string {
  const date = new Date(at)
  const day = date.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  })
  return `${day}, ${date.toISOString().slice(11, 16)} UTC`
}

/** The absolute flow and instance link that every template carries (SE-2). */
function linkOf(entry: MailEntry, publicUrl: string): string {
  const base = publicUrl.replace(/\/+$/, '')
  if (entry.flowSlug === undefined || entry.instanceId === undefined) return `${base}/app/`
  const query = `flow=${encodeURIComponent(entry.flowSlug)}&instance=${encodeURIComponent(entry.instanceId)}`
  return `${base}/app/?${query}`
}

/** Read one non-empty string field, or undefined. */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** Escape one value for the HTML body. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Hide the credentials of an SMTP URL before `doctor` prints it. */
function redactUrl(value: string): string {
  try {
    const url = new URL(value)
    if (url.password !== '') url.password = '***'
    if (url.username !== '') url.username = '***'
    return url.toString()
  } catch {
    return 'the configured SMTP URL'
  }
}

/** The message of an unknown error. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** One email template with its variables and a preview rendered from a sample (SE-2). */
export type MailTemplate = {
  readonly effect: string
  readonly label: string
  readonly variables: readonly string[]
  readonly preview: { readonly subject: string; readonly text: string; readonly html: string }
}

/** What every message about a submission names. */
const COMMON = ['form', 'number', 'starter', 'step', 'link'] as const

/** The effects that SE-2 names, each with its label and the variables its template reads. */
const TEMPLATE_CATALOG: readonly {
  readonly effect: string
  readonly label: string
  readonly variables: readonly string[]
}[] = [
  { effect: ASSIGNMENT_EMAIL, label: 'Task assigned', variables: [...COMMON, 'due', 'answers'] },
  {
    effect: SENT_BACK_NOTIFICATION,
    label: 'Sent back',
    variables: [...COMMON, 'actor', 'comment', 'due'],
  },
  {
    effect: ENDED_NOTIFICATION,
    label: 'Ended by an outcome',
    variables: ['form', 'number', 'step', 'link', 'actor', 'result', 'comment'],
  },
  {
    effect: COMPLETED_NOTIFICATION,
    label: 'Completed',
    variables: ['form', 'number', 'step', 'link', 'actor', 'outcome', 'comment'],
  },
  { effect: TAKEOVER_NOTIFICATION, label: 'Taken over', variables: [...COMMON, 'actor', 'reason'] },
  {
    effect: WITHDRAW_CANCEL_NOTIFICATION,
    label: 'Withdrawn or cancelled',
    variables: [...COMMON, 'actor', 'reason'],
  },
  { effect: UNDO_NOTIFICATION, label: 'Undone', variables: [...COMMON, 'actor', 'reason'] },
  { effect: REMINDER_EMAIL, label: 'Reminder', variables: [...COMMON, 'due', 'answers'] },
  { effect: ESCALATION_EMAIL, label: 'Escalation', variables: [...COMMON, 'due', 'answers'] },
  { effect: UNROUTABLE_ALERT, label: 'Unroutable', variables: COMMON },
  {
    effect: MENTION_EMAIL,
    label: 'Named in a comment',
    variables: [...COMMON, 'actor', 'comment'],
  },
]

/** What each kind of message is called, by its connector operation. */
export const MAIL_LABELS: ReadonlyMap<string, string> = new Map(
  TEMPLATE_CATALOG.map(({ effect, label }) => [effect, label])
)

/** A due time for the previews: a fixed one, so two reads agree (I6). */
const SAMPLE_DUE = Date.UTC(2027, 0, 15, 17)

/**
 * The catalog of the templates, one per event type that SE-2 names (#269):
 * each with its variables and a preview rendered from one sample entry at
 * the `review` step, so an administrator reads what a message says before
 * it is sent. A template reads no form value (SE-2), so the sample carries
 * none; the catalog is a pure function of the public URL (I6).
 */
export function templateCatalog(publicUrl: string): readonly MailTemplate[] {
  return TEMPLATE_CATALOG.map(({ effect, label, variables }) => {
    const reads = (name: string): boolean => variables.includes(name)
    const sample: MailEntry = {
      id: 'sample',
      effect,
      recipient: 'you@example.test',
      instanceId: '1ae97e20-sample',
      flowSlug: 'equipment-request',
      payload: {
        // An undo names no step.
        ...(effect === UNDO_NOTIFICATION ? {} : { step: 'review' }),
        ...(reads('result') ? { result: REJECTED } : {}),
        ...(reads('outcome') ? { outcome: 'approve' } : {}),
        ...(reads('comment')
          ? {
              comment:
                effect === COMPLETED_NOTIFICATION
                  ? 'Pick it up at the front desk.'
                  : 'Please add the missing attachment.',
            }
          : {}),
        ...(reads('reason') ? { reason: 'We agreed on it by phone.' } : {}),
      },
      facts: {
        form: 'Equipment request',
        starter: 'Sam Rivera',
        ...(reads('actor') ? { actor: 'Lee Okafor' } : {}),
        ...(reads('due') ? { dueAt: SAMPLE_DUE } : {}),
        ...(reads('answers') ? { outcomes: ['approve', 'send_back'] } : {}),
        ...(effect === WITHDRAW_CANCEL_NOTIFICATION ? { closed: 'cancelled' as const } : {}),
      },
    }
    const rendered = renderMail(sample, publicUrl)
    return {
      effect,
      label,
      variables,
      preview: { subject: rendered.subject, text: rendered.text, html: rendered.html },
    }
  })
}
