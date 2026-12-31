// SE-2, I6, I8, VT-11, ADR 0034: what an email says. One outbox row becomes one
// message: what happened and who did it, the request it is about, the few facts
// that decide what to do, one button and its plain address, and why the reader
// gets it. The words are the words of the product (engine/wording.ts).
//
// A message leaves the product, so it holds no answer of the form but two kinds:
// the subject of the request as this reader sees it, and the answers that the
// form names in `emailFields` and this reader may see. The worker asks the engine
// for both (server/requests.ts); nothing here reads a value on its own.
//
// Pure and deterministic (I6): the address, the name and the time zone of the
// installation and the present time come from the caller.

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
import {
  fullTime,
  humanize,
  listed,
  outcomePast,
  outcomeVerb,
  shortDay,
  through,
  throughActs,
} from '../engine/wording.js'
import { htmlOf, type Page, textOf } from './messageLayout.js'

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
  /** The type of the event that caused the message (I2). */
  readonly eventType?: string
  /** What the projections say about the request; the worker reads it at send time. */
  readonly facts?: MailFacts
}

/** What a message says about its request (SE-2), as its reader may know it (I8). */
export type MailFacts = {
  /** The number of the request (ADR 0026). */
  readonly number?: string
  /** What the request is about, for this reader; absent when they may not read it. */
  readonly subject?: string
  /** The title of the form. */
  readonly form?: string
  /** The display name of the person who started the request (ID-4). */
  readonly starter?: string
  /** Whether the reader is that person. */
  readonly own?: boolean
  /** The display name of the person whose action sent the message (ID-4). */
  readonly actor?: string
  /** The agent that did it for them (AG-2). */
  readonly agent?: string
  /** The reason that the event gives, when the message carries none itself. */
  readonly reason?: string
  /** Whether the request was withdrawn or cancelled (WF-4, WF-5). */
  readonly closed?: 'withdrawn' | 'cancelled'
  /** The name of the step of the message, and of the step that returned the request. */
  readonly step?: string
  readonly from?: string
  /** When the step of the message is due (SE-4). */
  readonly dueAt?: number
  /** What the step may answer (WF-2), and what the form calls it. */
  readonly outcomes?: readonly string[]
  readonly outcomeLabels?: Readonly<Record<string, string>>
  /** The answers that the form sends along, already in words (`emailFields`). */
  readonly answers?: readonly (readonly [label: string, value: string])[]
  /** The conditions that a decision set, for the people who have to keep them (VT-3, ADR 0021). */
  readonly conditions?: readonly string[]
  /** What the undone action was, when the reader may know it (S16). */
  readonly undone?: string
  /** The person who is away and for whom the reader gets the message (AS-8). */
  readonly standsFor?: string
  /** Who stands in for the reader, or for `person`, while they are away (AS-8). */
  readonly standIn?: string
  /** The person who is away, in a message about their absence (AS-8). */
  readonly person?: string
  /** For whom `actor` acted (AS-8). */
  readonly actorFor?: string
  /** The first day and the last one of the absence, as times. */
  readonly awayFrom?: number
  readonly awayUntil?: number
  /** The requests that a message about an absence lists, and how many it leaves out. */
  readonly requests?: readonly (readonly [number: string, words: string])[]
  readonly more?: number
}

/**
 * The message for a person who may not read the request any more, such as one
 * that somebody sends again months later (I8): it names the request and the
 * form, and nothing that anybody wrote about it.
 */
export function withoutWords(entry: MailEntry): MailEntry {
  const { comment: _comment, reason: _reason, ...payload } = entry.payload
  const { reason: _why, ...facts } = entry.facts ?? {}
  return { ...entry, payload, facts }
}

/** What every message of an installation shares. */
export type MailSite = {
  readonly publicUrl: string
  /** The name of the organization; empty names the product alone. */
  readonly organization?: string
  /** The time zone of the organization, from the IANA list. */
  readonly timeZone: string
  readonly now: number
}

/** One rendered email: the subject and the two bodies that the transport sends. */
export type RenderedMail = {
  readonly to: string
  readonly subject: string
  readonly text: string
  readonly html: string
}

/** How long the subject of a request may be in the subject line, so that the due day stays in sight. */
const SUBJECT_PART = 72

/** Render one outbox row into an email (SE-2). The HTML body escapes every value. */
export function renderMail(entry: MailEntry, site: MailSite): RenderedMail {
  const to = nonEmpty(entry.recipient)
  if (to === undefined) {
    throw new Error(`mail: ${entry.effect} has no email address for its recipient`)
  }
  const { facts = {} } = entry
  const base = site.publicUrl.replace(/\/+$/, '')
  const { subject, title, lead, quote, note, rows, why, place } = messageOf(entry, site)
  const form = formOf(entry)
  const page: Page = {
    subject,
    organization: nonEmpty(site.organization),
    number: facts.number,
    title: title ?? facts.subject ?? form ?? 'Request',
    lead,
    quote,
    note,
    rows,
    action:
      place !== undefined
        ? { label: place.label, url: `${base}${place.path}` }
        : {
            label: facts.number === undefined ? 'Open request' : `Open ${facts.number}`,
            url:
              entry.instanceId === undefined
                ? `${base}/inbox`
                : `${base}/requests/${encodeURIComponent(facts.number ?? entry.instanceId)}`,
          },
    why,
    preferences: `${base}/preferences`,
  }
  return { to, subject, text: textOf(page), html: htmlOf(page) }
}

/** What one kind of message says of itself. */
type Message = Pick<Page, 'subject' | 'lead' | 'quote' | 'note' | 'rows' | 'why'> & {
  /** The heading and the button of a message that is about no single request. */
  readonly title?: string
  readonly place?: { readonly label: string; readonly path: string }
}
type Rows = Page['rows']

function messageOf(entry: MailEntry, site: MailSite): Message {
  const { facts = {}, payload } = entry
  const ofAbsence = absenceMessage(entry, site)
  if (ofAbsence !== undefined) return ofAbsence
  const { dueAt, starter, own = false } = facts
  const step = facts.step ?? (nonEmpty(payload.step) && humanize(String(payload.step)))
  const forStep = step === undefined ? '' : ` (${step})`
  const { standsFor } = facts
  const actor = throughActs(actingName(facts) ?? 'Somebody', facts.agent)
  const what = own ? 'your request' : 'this request'
  const form = formOf(entry)
  const about = clip(facts.subject ?? form ?? 'Request', SUBJECT_PART)
  const name = facts.number === undefined ? about : `${facts.number} ${about}`
  const outcomes = facts.outcomes ?? []
  const verbs = outcomes.map((outcome) => outcomeVerb(outcome, facts.outcomeLabels))
  const approval = outcomes.some((outcome) => outcome === 'approve')

  const day = dueAt === undefined ? '' : shortDay(dueAt, site.timeZone, site.now)
  const late = dueAt !== undefined && dueAt < site.now
  const due = dueAt === undefined ? '' : late ? `, was due ${day}` : `, due ${day}`
  const dueRow: Rows =
    dueAt === undefined ? [] : [[late ? 'Was due' : 'Due', fullTime(dueAt, site.timeZone)]]
  const basics: (readonly [string, string])[] = [
    ...(starter === undefined || own ? [] : ([['Requester', starter]] as const)),
    // Without a subject of its own the request has the title of the form already.
    ...(form === undefined || facts.subject === undefined || facts.subject === form
      ? []
      : ([['Form', form]] as const)),
  ]
  const answers = facts.answers ?? []
  const choices: Rows = verbs.length < 2 ? [] : [['You can', listed(verbs)]]
  if (facts.conditions !== undefined && facts.conditions.length > 0) {
    basics.push(['Conditions', facts.conditions.join('; ')])
  }
  /** For the one who has to act: everything that helps to decide. */
  const task: Rows = [...basics, ...answers, ...dueRow, ...choices]

  /** Whose approval or action the message is about: the reader's, or that of the person who is away. */
  const whose = standsFor === undefined ? 'your' : `${standsFor}’s`
  /** What a task says while somebody is away (AS-8): to the stand-in, and to the person. */
  const away = awayNote(facts, site)
  const assigned = (thing: string): string =>
    standsFor === undefined
      ? `${thing} is assigned to you`
      : `${thing} is assigned to ${standsFor} and you stand in`

  const actingPerson = actingName(facts)
  const said = (
    key: 'comment' | 'reason',
    who = actingPerson && through(actingPerson, facts.agent)
  ): Pick<Message, 'quote'> => {
    const words = nonEmpty(payload[key]) ?? (key === 'reason' ? facts.reason : undefined)
    return words === undefined ? {} : { quote: { who, words } }
  }

  switch (entry.effect) {
    case ASSIGNMENT_EMAIL: {
      const why = assigned(step ?? 'the request')
      if (entry.eventType === TASK_REASSIGNED) {
        return {
          subject: `Assigned to ${standsFor ?? 'you'}: ${name}${due}`,
          lead: `${actor} assigned ${what} to ${standsFor ?? 'you'}${forStep}.`,
          ...said('reason'),
          ...away,
          rows: task,
          why,
        }
      }
      return {
        subject: `${approval ? 'Approval needed' : 'Action needed'}${standsFor === undefined ? '' : ` for ${standsFor}`}: ${name}${due}`,
        lead: approval
          ? starter === undefined || own
            ? `${own ? 'Your request' : 'This request'} needs ${whose} approval${forStep}.`
            : `${starter} asks for ${whose} approval${forStep}.`
          : `${own ? 'Your request' : starter === undefined ? 'This request' : `A request from ${starter}`} needs ${whose} action${forStep}.`,
        ...away,
        rows: task,
        why,
      }
    }
    case SENT_BACK_NOTIFICATION:
      return {
        subject: `Returned for changes: ${name}${due}`,
        lead: own
          ? `${actor} returned your request for changes${facts.from === undefined ? '' : ` (${facts.from})`}. Change it and submit it again.`
          : `${actor} returned this request to ${standsFor ?? 'you'} for changes${forStep}.`,
        ...said('comment'),
        ...away,
        rows: [...basics, ...dueRow],
        why: own ? 'you submitted this request' : assigned(step ?? 'the request'),
      }
    case ENDED_NOTIFICATION: {
      const result = nonEmpty(payload.result) ?? 'done'
      const outcome = nonEmpty(payload.outcome)
      return {
        subject: `${humanize(result)}: ${name}`,
        lead:
          result === REJECTED
            ? `${actor} rejected your request${forStep}.`
            : `${actor} ended your request${forStep} with the result “${humanize(result)}”.`,
        ...said('comment'),
        rows: [
          ...basics,
          // "Reject" says no more than the lead; another word of the form does.
          ...(outcome === undefined || outcome === 'reject'
            ? []
            : ([['Outcome', outcomeVerb(outcome, facts.outcomeLabels)]] as const)),
        ],
        why: 'you submitted this request',
      }
    }
    case COMPLETED_NOTIFICATION: {
      const outcome = nonEmpty(payload.outcome)
      const plain = outcome === undefined || /^(submit|complete|done)$/.test(outcome)
      return {
        subject: `Completed: ${name}`,
        lead: [
          'Your request is complete.',
          facts.actor === undefined
            ? ''
            : ` ${actor} finished the last step${step === undefined ? '' : `, ${step}`}.`,
        ].join(''),
        ...said('comment'),
        rows: [
          ...basics,
          ...(plain ? [] : ([['Outcome', outcomePast(outcome, facts.outcomeLabels)]] as const)),
        ],
        why: 'you submitted this request',
      }
    }
    case TAKEOVER_NOTIFICATION:
      return {
        subject: `Taken over: ${name}`,
        lead: `${actor} took over ${what} from you${forStep}. You have nothing more to do on it.`,
        ...said('reason'),
        rows: basics,
        why: 'the request was yours to act on',
      }
    case WITHDRAW_CANCEL_NOTIFICATION: {
      const { closed } = facts
      const how = closed ?? 'closed'
      const verb =
        closed === 'withdrawn' ? 'withdrew' : closed === 'cancelled' ? 'cancelled' : 'closed'
      return {
        subject: `${humanize(how)}: ${name}`,
        lead: `${facts.actor === undefined ? `${own ? 'Your' : 'This'} request was ${how}` : `${actor} ${verb} ${what}`}. You have nothing more to do on it.`,
        ...said('reason'),
        rows: [...basics, ...(step === undefined ? [] : ([['Open step', step]] as const))],
        why: 'the request was yours to act on',
      }
    }
    case UNDO_NOTIFICATION:
      return {
        subject: `Undone: ${name}`,
        lead: `${actor} undid an earlier action on ${what}. An email about that action went to you.`,
        ...said('reason'),
        rows: [
          ...basics,
          ...(facts.undone === undefined ? [] : ([['Undone', facts.undone]] as const)),
        ],
        why: 'you got an email about the action',
      }
    case MENTION_EMAIL:
      return {
        subject: `${actor} mentioned you: ${name}`,
        lead: `${actor} mentioned you in a comment on ${what}.`,
        ...said('comment'),
        ...(payload.audience === undefined
          ? {}
          : { note: 'Only the people who decide on the request can read this comment.' }),
        rows: basics,
        why: 'a comment mentions you',
      }
    case REMINDER_EMAIL: {
      const wait = approval ? 'approval' : 'action'
      return {
        subject: `Reminder${standsFor === undefined ? '' : ` for ${standsFor}`}: ${name}${due}`,
        lead: `${
          facts.actor === undefined
            ? `${own ? 'Your request' : 'This request'} still waits for ${whose} ${wait}${forStep}.`
            : `${facts.actor} reminds you that ${what} waits for ${whose} ${wait}${forStep}.`
        }${late ? ` It is overdue since ${day}.` : ''}`,
        ...said('comment'),
        ...away,
        rows: task,
        why:
          standsFor === undefined
            ? 'the request waits for you'
            : `the request waits for ${standsFor} and you stand in`,
      }
    }
    case ESCALATION_EMAIL:
      return {
        subject: `Overdue: ${name}${day === '' ? '' : `, due ${day}`}`,
        lead: `${own ? 'Your request' : 'This request'} is past its due time${forStep}.`,
        ...away,
        rows: task,
        why:
          step === undefined
            ? 'the request is overdue'
            : `${step} is overdue and the form names you for that`,
      }
    case UNROUTABLE_ALERT:
      return {
        subject: `No assignee: ${name}`,
        lead:
          facts.person === undefined || facts.standIn === undefined
            ? `Nobody can act on ${what}${forStep}, or fewer people than the step needs. Open it and choose who acts on it.`
            : `Nobody can act on ${what} now${forStep}. ${facts.person} is away until ${dayIn(facts.awayUntil, site)}, and ${facts.standIn}, who stands in, submitted it or has a decision of their own on it. It waits until ${facts.person} is back, unless you assign it to somebody else.`,
        rows: basics,
        why: form === undefined ? 'you own the form' : `you own the form ${form}`,
      }
    default:
      return {
        subject: `Update: ${name}`,
        lead: `There is news on ${what}${forStep}.`,
        rows: basics,
        why: 'the request concerns you',
      }
  }
}

/** Who acted, and for whom while that person is away (AS-8). */
function actingName({ actor, actorFor }: MailFacts): string | undefined {
  return actor === undefined || actorFor === undefined ? actor : `${actor} (for ${actorFor})`
}

const dayIn = (at: number | undefined, { timeZone, now }: MailSite): string =>
  at === undefined ? 'the last day' : shortDay(at, timeZone, now)

/** The sentence about an absence under a task (AS-8). */
function awayNote(facts: MailFacts, site: MailSite): Pick<Message, 'note'> {
  const { standsFor, standIn, awayUntil } = facts
  const until = awayUntil === undefined ? '' : ` until ${dayIn(awayUntil, site)}`
  if (standsFor !== undefined) {
    return {
      note: `You stand in for ${standsFor}${until}. You act in your own name, and the history names you both.`,
    }
  }
  return standIn === undefined
    ? {}
    : { note: `You are away${until}, so ${standIn} has this task too.` }
}

/** The messages that are about an absence and not about one request (AS-8, SE-5). */
function absenceMessage({ effect, facts = {}, payload }: MailEntry, site: MailSite) {
  const { person = 'Somebody', standIn = 'Somebody', requests = [], more = 0 } = facts
  const until = dayIn(facts.awayUntil, site)
  const rows: Rows = [...requests, ...(more === 0 ? [] : [['And', `${more} more`] as const])]
  const count = requests.length + more
  const inbox = { label: 'Open your inbox', path: '/inbox' }
  switch (effect) {
    case STAND_IN_STARTED: {
      const waits =
        count === 0
          ? 'Nothing waits now. You get an email for each new task.'
          : count === 1
            ? 'One request waits now.'
            : `${count} requests wait now.`
      return {
        subject: `You stand in for ${person} until ${until}`,
        title: `You stand in for ${person}`,
        lead: `${person} is away until ${until}, and you act on what waits for them. ${waits}`,
        ...(facts.reason === undefined ? {} : { quote: { who: person, words: facts.reason } }),
        note: 'You act in your own name, and the history names you both. You see these requests and nothing else of theirs.',
        rows,
        why: `you are the stand-in of ${person}`,
        place: inbox,
      }
    }
    case ABSENCE_OVER: {
      const from = dayIn(facts.awayFrom, site)
      const period = from === until ? `on ${until}` : `from ${from} to ${until}`
      const done = count === 1 ? 'one decision' : `${count === 0 ? 'no' : count} decisions`
      return {
        subject: `Your absence is over: ${done} for you`,
        title: 'Your absence is over',
        lead: `${standIn} stood in for you ${period} and made ${done} for you. What still waits is yours alone again.`,
        rows,
        why: 'you named a stand-in',
        place: inbox,
      }
    }
    case STAND_IN_GONE: {
      const mine = payload.to === payload.person
      return {
        subject: mine ? 'Nobody stands in for you' : `Nobody stands in for ${person}`,
        title: mine ? 'Nobody stands in for you' : `Nobody stands in for ${person}`,
        lead: `The account of ${standIn} is closed. ${standIn} was to stand in for ${mine ? 'you' : person} until ${until}, so the work waits until somebody else is chosen.`,
        rows: [],
        why: mine ? 'you named a stand-in' : 'you administer CoForms',
        place: mine
          ? { label: 'Choose another person', path: '/preferences/away' }
          : {
              label: `Open ${person}`,
              path: `/people/${encodeURIComponent(String(payload.person))}`,
            },
      }
    }
    default:
      return undefined
  }
}

const formOf = ({ facts, flowSlug }: MailEntry): string | undefined =>
  facts?.form ?? (flowSlug === undefined ? undefined : humanize(flowSlug))

/** Read one non-empty string field, or undefined. */
function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function clip(text: string, most: number): string {
  const letters = [...text]
  return letters.length <= most
    ? text
    : `${letters
        .slice(0, most - 1)
        .join('')
        .trimEnd()}…`
}
