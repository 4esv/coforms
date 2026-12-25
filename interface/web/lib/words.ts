// Every word that a value becomes, in one place (SCREENS.md 0): the status of a
// request, the outcome of a step, a date, a duration, an amount. Pure: the
// caller passes the time.

import type { InstanceView, Submission } from '../../client/client.js'

export {
  fieldWords,
  mailLabel,
  moneyValue,
  routeOf,
} from '../../app/format.js'

import { moneyValue, humanize as spoken } from '../../app/format.js'

/** Every condition of a form in words comes from one module (lib/conditions.ts). */
export { conditionSentence as conditionWords } from './conditions.js'

const INITIALS = /\b(?:ceo|cfo|cio|ciso|hr|irb|pdf|url|vp)\b/gi
/** An id with or without its dashes. Nobody reads one, so no word is made of it. */
const ID = /^[0-9a-f]{8}[- _]?(?:[0-9a-f]{4}[- _]?){3}[0-9a-f]{12}$/i
/** A key as a person reads it: "ciso_approval" is "CISO approval". */
export const humanize = (key: string): string =>
  ID.test(key.trim()) ? 'Unknown' : spoken(key).replace(INITIALS, (word) => word.toUpperCase())

/** Colour means status and nothing else, so these five are all there are. */
export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'error'

export type StatusKey =
  | 'draft'
  | 'waiting'
  | 'in-review'
  | 'returned'
  | 'no-assignee'
  | 'completed'
  | 'rejected'
  | 'ended'
  | 'withdrawn'
  | 'cancelled'

export interface StatusWords {
  readonly key: StatusKey
  readonly label: string
  readonly tone: Tone
}

/** The one table of states: every list, header, menu and report reads it. */
export const STATUS: Readonly<Record<StatusKey, StatusWords>> = {
  draft: { key: 'draft', label: 'Draft', tone: 'neutral' },
  waiting: { key: 'waiting', label: 'Waiting', tone: 'accent' },
  'in-review': { key: 'in-review', label: 'In review', tone: 'accent' },
  returned: { key: 'returned', label: 'Returned', tone: 'warning' },
  'no-assignee': { key: 'no-assignee', label: 'No assignee', tone: 'error' },
  completed: { key: 'completed', label: 'Completed', tone: 'success' },
  rejected: { key: 'rejected', label: 'Rejected', tone: 'error' },
  ended: { key: 'ended', label: 'Ended', tone: 'neutral' },
  withdrawn: { key: 'withdrawn', label: 'Withdrawn', tone: 'neutral' },
  cancelled: { key: 'cancelled', label: 'Cancelled', tone: 'neutral' },
}

const ended = (result: string): StatusWords =>
  result === 'rejected' ? STATUS.rejected : { ...STATUS.ended, label: humanize(result) }

/** Where a request of a list stands. */
export function statusOf(row: Submission): StatusWords {
  if (row.result !== undefined) return ended(row.result)
  if (row.state === 'done') return STATUS.completed
  if (row.state === 'withdrawn') return STATUS.withdrawn
  if (row.state === 'cancelled') return STATUS.cancelled
  if (row.state === 'draft') return row.revisions > 0 ? STATUS.returned : STATUS.draft
  if (row.unroutable) return STATUS['no-assignee']
  if (row.steps.find((step) => step.key === row.currentStep)?.state === 'sent-back') {
    return STATUS.returned
  }
  return row.holder === undefined ? STATUS.waiting : STATUS['in-review']
}

/** Where a request that was read in full stands. */
export function statusOfView(view: InstanceView): StatusWords {
  if (view.ended !== undefined) return ended(view.ended.result)
  const { status } = view
  const step = view.tracker.find((entry) => entry.key === status.currentStep)
  if (status.state === 'done') return STATUS.completed
  if (status.state === 'withdrawn') return STATUS.withdrawn
  if (status.state === 'cancelled') return STATUS.cancelled
  if (status.state === 'draft') return step?.comment === undefined ? STATUS.draft : STATUS.returned
  if (status.queue !== undefined) return STATUS['no-assignee']
  if (step?.state === 'sent-back') return STATUS.returned
  return status.holder === undefined && (step?.decisions ?? []).length === 0
    ? STATUS.waiting
    : STATUS['in-review']
}

/** What a table says of a word that people chose: a form may call an outcome `constructor`. */
function ownOf<T>(table: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return table !== undefined && Object.hasOwn(table, key) ? table[key] : undefined
}

const VERBS: Readonly<Record<string, readonly [string, string]>> = {
  approve: ['Approve', 'Approved'],
  reject: ['Reject', 'Rejected'],
  decline: ['Decline', 'Declined'],
  deny: ['Deny', 'Denied'],
  send_back: ['Return for changes', 'Returned for changes'],
  'send-back': ['Return for changes', 'Returned for changes'],
  sendback: ['Return for changes', 'Returned for changes'],
  submit: ['Submit', 'Submitted'],
  complete: ['Submit', 'Completed'],
  done: ['Submit', 'Completed'],
}

/** The first word of an outcome of a form, in history: "Approve with conditions" becomes "Approved with conditions". */
const PAST: Readonly<Record<string, string>> = {
  accept: 'Accepted',
  activate: 'Activated',
  approve: 'Approved',
  assign: 'Assigned',
  confirm: 'Confirmed',
  escalate: 'Escalated',
  forward: 'Forwarded',
  issue: 'Issued',
  mark: 'Marked',
  refer: 'Referred',
  report: 'Reported',
  reopen: 'Reopened',
  sign: 'Signed',
  verify: 'Verified',
}

/** An outcome for the person who acts: "Approve". */
export const outcomeVerb = (outcome: string): string =>
  ownOf(VERBS, outcome)?.[0] ?? humanize(outcome)
/** An outcome in history: "Approved". `label` is what the form calls it, as "Refer to the committee". */
export const outcomePast = (outcome: string, label?: string): string => {
  const [verb, known] = ownOf(VERBS, outcome) ?? []
  if (known !== undefined && (label === undefined || label === verb)) return known
  const words = label ?? humanize(outcome)
  const [first = '', ...rest] = words.split(' ')
  const past = ownOf(PAST, first.toLowerCase())
  if (past === undefined && known !== undefined) return known
  return past === undefined ? `Chose “${words}”` : [past, ...rest].join(' ')
}
/** Whether an outcome refuses, so its button and its history show it. */
export const refuses = (outcome: string): boolean =>
  outcome === 'reject' || outcome === 'decline' || outcome === 'deny'
export const returns = (outcome: string): boolean => outcomeVerb(outcome) === 'Return for changes'

const DAY = 86_400_000
/** How a person wants dates and times; what is absent follows the browser (lib/dates.ts sets it). */
export interface DateFormat {
  readonly locale?: string
  readonly timeZone?: string
  readonly hour12?: boolean
}
let format: DateFormat = {}
export const setDateFormat = (next: DateFormat): void => {
  format = next
}
export const dateLocale = (): string | undefined => format.locale
const zone = (): Intl.DateTimeFormatOptions =>
  format.timeZone === undefined ? {} : { timeZone: format.timeZone }
const cycle = (): Intl.DateTimeFormatOptions =>
  format.hour12 === undefined ? {} : { hourCycle: format.hour12 ? 'h12' : 'h23' }

/** The start of the day of a time, to compare days with. */
const dayOf = (at: number): number =>
  format.timeZone === undefined
    ? new Date(at).setHours(0, 0, 0, 0)
    : Date.parse(new Date(at).toLocaleDateString('sv-SE', zone()))
const yearOf = (at: number): number => new Date(dayOf(at) + DAY / 2).getFullYear()
const clock = (at: number): string =>
  new Date(at).toLocaleTimeString(format.locale, {
    hour: 'numeric',
    minute: '2-digit',
    ...zone(),
    ...cycle(),
  })

/** So far away a date needs its year: nobody asks which January comes after December. */
const FAR = 183 * DAY

/** The date of a table: the time of today, "24 Dec", and the year when the date is far away. */
export function shortDate(at: number, now: number): string {
  if (Math.abs(now - at) < DAY && dayOf(at) === dayOf(now)) return clock(at)
  const other = yearOf(at) !== yearOf(now) && Math.abs(now - at) > FAR
  return new Date(at).toLocaleDateString(format.locale, {
    day: 'numeric',
    month: 'short',
    ...zone(),
    ...(other ? { year: 'numeric' } : {}),
  })
}

/** The whole time, for a tooltip and a history. */
export const exactTime = (at: number): string =>
  new Date(at).toLocaleString(format.locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...zone(),
    ...cycle(),
  })

/** The time of an event in a log, to the second: "Dec 24, 2:00:28 PM". */
export const logTime = (at: number, now: number): string =>
  new Date(at).toLocaleString(format.locale, {
    month: 'short',
    day: 'numeric',
    ...(yearOf(at) === yearOf(now) ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    ...zone(),
    ...cycle(),
  })

/** The zone that every time shows in: "EST". */
export const zoneName = (at: number): string =>
  new Intl.DateTimeFormat(format.locale, { timeZoneName: 'short', ...zone() })
    .formatToParts(at)
    .find((part) => part.type === 'timeZoneName')?.value ?? 'local time'

/** As exact as it matters: "40 min", "23 h", "2 d 4 h", "6 d". */
export function duration(milliseconds: number): string {
  const minutes = Math.max(1, Math.round(milliseconds / 60_000))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h`
  const days = Math.floor(hours / 24)
  // From three days on the hours are gone, so the day is the nearest one: a chart beside it agrees.
  if (days > 2) return `${Math.round(minutes / 1440)} d`
  return hours % 24 === 0 ? `${days} d` : `${days} d ${hours % 24} h`
}

export interface DueWords {
  readonly text: string
  readonly tone: 'error' | 'warning' | 'neutral'
}

/** The due time: "Due tomorrow", "28 Dec", "2 days overdue". What is near says so in words. */
export function dueWords(dueAt: number, now: number): DueWords {
  if (dueAt < now) {
    const days = Math.floor((now - dueAt) / DAY)
    const hours = Math.floor((now - dueAt) / 3_600_000)
    const text =
      days > 0
        ? `${days} ${days === 1 ? 'day' : 'days'} overdue`
        : hours > 0
          ? `${hours} h overdue`
          : `${Math.max(1, Math.floor((now - dueAt) / 60_000))} min overdue`
    return { text, tone: 'error' }
  }
  const days = Math.round((dayOf(dueAt) - dayOf(now)) / DAY)
  const text =
    days === 0 ? `Due today, ${clock(dueAt)}` : days === 1 ? 'Due tomorrow' : shortDate(dueAt, now)
  return { text, tone: days <= 1 ? 'warning' : 'neutral' }
}

/** The due time in a sentence: "due tomorrow", "due 28 Dec", "2 days overdue". */
export function dueInSentence(dueAt: number, now: number): string {
  const { text, tone } = dueWords(dueAt, now)
  return tone === 'neutral' ? `due ${text}` : text.replace(/^Due/, 'due')
}

/** An amount, always with its cents: "$4,345.00" when the form names a currency, else "4,345.00". */
export const amount = (value: number, currency?: string): string =>
  currency === undefined
    ? moneyValue(value)
    : value.toLocaleString(undefined, { style: 'currency', currency })

/** "2 comments, 1 new": all of them, as the request counts them, and the ones to read. */
export const commentWords = (row: {
  readonly comments?: number
  readonly newComments?: number
}): string =>
  `${count(row.comments ?? 0, 'comment')}${row.newComments === undefined ? '' : `, ${row.newComments} new`}`

/** "1 request", "12 requests". */
export const count = (value: number, one: string, many = `${one}s`): string =>
  `${value.toLocaleString()} ${value === 1 ? one : many}`

/** Who did something, with the agent that did it for them (AG-2): "Priya Shah, through Desk helper". */
export const through = (person: string, agent: { readonly name: string } | undefined): string =>
  agent === undefined ? person : `${person}, through ${agent.name}`
/** The same before a verb: "Priya Shah, through Desk helper, commented". */
export const throughActs = (
  person: string,
  agent: { readonly name: string } | undefined
): string => (agent === undefined ? person : `${through(person, agent)},`)

/** What an agent had to do with a decision (AG-4): "Prepared by Desk helper, changed by Priya Shah". */
export const preparedWords = (
  prepared: { readonly agent?: { readonly name: string }; readonly changed: boolean } | undefined,
  person: string
): string | undefined =>
  prepared?.agent === undefined
    ? undefined
    : `Prepared by ${prepared.agent.name}${prepared.changed ? `, changed by ${person === 'You' ? 'you' : person}` : ''}`
