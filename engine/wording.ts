// SE-2, OU-1, VT-1, A4, I6: the words of what leaves the product. An email and
// a printed request say the status, the outcome, the date and the amount the way
// the screens do (interface/web/lib/words.ts); tools/wording.test.ts holds the
// two together. Pure: the caller passes the time and the time zone, because the
// server does not know those of the reader.

import type { Field, FlowDefinition, FlowStep, JsonValue } from './definition.js'

/** What a step may say of itself for people: its label and the labels of its outcomes. */
export type Named = {
  readonly key: string
  readonly label?: string
  readonly outcomeLabels?: Readonly<Record<string, string>>
}

const INITIALS = /\b(?:ceo|cfo|cio|ciso|hr|irb|pdf|url|vp)\b/gi

/** A key as a person reads it: "dept-chair" is "Dept chair", "ciso_approval" is "CISO approval". */
export function humanize(key: string): string {
  const text = key.replace(/[-_.]+/g, ' ').trim()
  const words = text === '' ? key : text.charAt(0).toUpperCase() + text.slice(1)
  return words.replace(INITIALS, (word) => word.toUpperCase())
}

/** The name of a step: its label, else its key in words. */
export function stepName(definition: Pick<FlowDefinition, 'steps'> | undefined, key: string) {
  const step: Named | undefined = definition?.steps.find((one: FlowStep) => one.key === key)
  return step?.label ?? humanize(key)
}

/** What people read for some parts of a step (WF-6): "Legal and Finance". */
export function partNames(step: Pick<FlowStep, 'parts'> | undefined, keys: readonly string[]) {
  const names = keys.map(
    (key) => step?.parts?.find((part) => part.key === key)?.label ?? humanize(key)
  )
  return listed(names, 'and')
}

/** What a table says of a word that people chose: a form may call an outcome `constructor`. */
function ownOf<T>(table: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return table !== undefined && Object.hasOwn(table, key) ? table[key] : undefined
}

const VERBS: Readonly<Record<string, readonly [act: string, past: string]>> = {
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
export function outcomeVerb(outcome: string, labels?: Named['outcomeLabels']): string {
  return ownOf(labels, outcome) ?? ownOf(VERBS, outcome)?.[0] ?? humanize(outcome)
}

/** An outcome in history: "Approved", or what the form calls it: "Referred to committee". */
export function outcomePast(outcome: string, labels?: Named['outcomeLabels']): string {
  const label = ownOf(labels, outcome)
  const [verb, known] = ownOf(VERBS, outcome) ?? []
  if (known !== undefined && (label === undefined || label === verb)) return known
  const words = label ?? humanize(outcome)
  const [first = '', ...rest] = words.split(' ')
  const past = ownOf(PAST, first.toLowerCase())
  if (past === undefined && known !== undefined) return known
  return past === undefined ? `Chose “${words}”` : [past, ...rest].join(' ')
}

/** Who did something, with the agent that did it for them (AG-2): "Priya Shah, through Desk helper". */
export function through(person: string, agent: string | undefined): string {
  return agent === undefined ? person : `${person}, through ${agent}`
}

/** The same before a verb, as an email has it: "Priya Shah, through Desk helper, commented". */
export function throughActs(person: string, agent: string | undefined): string {
  return agent === undefined ? person : `${through(person, agent)},`
}

/** What an agent had to do with a decision (AG-4): "Prepared by Desk helper, changed by Priya Shah". */
export function preparedBy(agent: string, changed: boolean, person: string): string {
  return `Prepared by ${agent}${changed ? `, changed by ${person}` : ''}`
}

/** "Approve", "Approve or Reject", "Approve, Reject or Return for changes". */
export function listed(items: readonly string[], joint: 'or' | 'and' = 'or'): string {
  const last = items.at(-1) ?? ''
  return items.length < 2 ? last : `${items.slice(0, -1).join(', ')} ${joint} ${last}`
}

/** One part of an open step, for the sentence about them. */
export type PartWords = {
  readonly key: string
  readonly label?: string
  readonly state: string
}

/**
 * Who an open step with parts waits for, and what came of the others (S20,
 * VT-3): "Waits for Registrar. Advisor and Finance approved." It is empty for a
 * step without parts. A part that does not apply is left out.
 */
export function partsSentence(parts: readonly PartWords[] = []): string {
  const named = (state: string): readonly string[] =>
    parts.flatMap((part) => (part.state === state ? [part.label ?? humanize(part.key)] : []))
  const waiting = named('waiting')
  const approved = named('approved')
  return [
    ...(waiting.length === 0 ? [] : [`Waits for ${listed(waiting, 'and')}.`]),
    ...(approved.length === 0 ? [] : [`${listed(approved, 'and')} approved.`]),
  ].join(' ')
}

/** "a, b and c". */
export function and(items: readonly string[]): string {
  const last = items.at(-1) ?? ''
  return items.length < 2 ? last : `${items.slice(0, -1).join(', ')} and ${last}`
}

const LOCALE = 'en-US'

/** The newer versions of the language data put a narrow space before AM, which few fonts have. */
function write(at: number, timeZone: string, style: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(LOCALE, { timeZone, ...style })
    .format(at)
    .replace(/[\u00a0\u202f]/g, ' ')
}

/** Whether this server knows a time zone, by its name in the IANA list. */
export function isTimeZone(name: string): boolean {
  try {
    write(0, name, {})
    return name !== ''
  } catch {
    return false
  }
}

const yearOf = (at: number, zone: string): string => write(at, zone, { year: 'numeric' })
const HALF_YEAR = 183 * 86_400_000

/** "Jan 2", with the year when it is another one and not near. */
export function shortDay(at: number, zone: string, now: number): string {
  const other = Math.abs(at - now) > HALF_YEAR && yearOf(at, zone) !== yearOf(now, zone)
  return write(at, zone, {
    month: 'short',
    day: 'numeric',
    ...(other ? { year: 'numeric' } : {}),
  })
}

/** "Sat, Jan 2, 2027, 5:00 PM EST": a time that a reader in any zone understands. */
export function fullTime(at: number, zone: string): string {
  return write(at, zone, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
}

/** "Jan 2, 2027, 5:00 PM", where the zone stands once beside many times. */
export function dayAndTime(at: number, zone: string): string {
  return write(at, zone, { dateStyle: 'medium', timeStyle: 'short' })
}

/** "Jan 2, 2027". */
export function longDay(at: number, zone: string): string {
  return write(at, zone, { dateStyle: 'medium' })
}

/** A stored day (`2027-01-02`) as people write it; any other text stays as it is. */
export function dayValue(value: string): string {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : Number.NaN
  return Number.isNaN(at) ? value : longDay(at, 'UTC')
}

/** An amount with its two decimals, and with its currency when the form names one. */
export function amountValue(value: number, currency?: string): string {
  if (currency === undefined) {
    return value.toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  }
  return value.toLocaleString(LOCALE, { style: 'currency', currency }).replace(/\u00a0/g, ' ')
}

/** What a field says of itself for people; `currency` is that of a money field. */
export type AnswerField = Pick<Field, 'key' | 'control' | 'label'> & { readonly currency?: string }

/**
 * One answer in words, or an empty text when there is none. A table and a
 * signature have no words of one line; the caller shows them in their own way.
 */
export function answerWords(
  field: AnswerField,
  value: JsonValue | undefined,
  nameOf: (person: string) => string | undefined = () => undefined
): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'number') {
    return field.control === 'money'
      ? amountValue(value, field.currency)
      : value.toLocaleString(LOCALE, { maximumFractionDigits: 10 })
  }
  if (typeof value === 'string') {
    if (field.control === 'date') return dayValue(value)
    if (field.control === 'yes-no') return humanize(value)
    if (field.control === 'user') return nameOf(value) ?? 'Unknown person'
    return value
  }
  if (isList(value)) {
    return value
      .map((entry) => answerWords(field, entry, nameOf))
      .filter((text) => text !== '')
      .join(', ')
  }
  if (typeof value.name === 'string' && field.control === 'file') return fileWords(value)
  return Object.values(value)
    .map((entry) => answerWords({ ...field, control: 'text' }, entry, nameOf))
    .filter((text) => text !== '')
    .join(', ')
}

const isList = (value: JsonValue): value is readonly JsonValue[] => Array.isArray(value)

/** "quotation.pdf (240 KB)". */
function fileWords(file: Readonly<Record<string, JsonValue>>): string {
  const { name, size } = file
  if (typeof size !== 'number') return String(name)
  const kilobytes = size / 1024
  return `${String(name)} (${kilobytes < 1000 ? `${Math.max(1, Math.round(kilobytes))} KB` : `${(kilobytes / 1024).toFixed(1)} MB`})`
}

export type StatusTone = 'neutral' | 'accent' | 'success' | 'warning' | 'error'

/** What the status of a request reads. */
export type Standing = {
  readonly state: string
  readonly result?: string
  /** The open step reached nobody (I10). */
  readonly unassigned: boolean
  /** The open step was returned for changes (WF-3). */
  readonly returned: boolean
  /** Somebody took the open step or decided on it. */
  readonly opened: boolean
}

/** The one table of states (SCREENS.md 0): the label and what its colour means. */
export function statusWords(standing: Standing): {
  readonly label: string
  readonly tone: StatusTone
} {
  const { result, state } = standing
  if (result === 'rejected') return { label: 'Rejected', tone: 'error' }
  if (result !== undefined) return { label: humanize(result), tone: 'neutral' }
  if (state === 'done') return { label: 'Completed', tone: 'success' }
  if (state === 'withdrawn') return { label: 'Withdrawn', tone: 'neutral' }
  if (state === 'cancelled') return { label: 'Cancelled', tone: 'neutral' }
  if (standing.returned) return { label: 'Returned', tone: 'warning' }
  if (state === 'draft') return { label: 'Draft', tone: 'neutral' }
  if (standing.unassigned) return { label: 'No assignee', tone: 'error' }
  return { label: standing.opened ? 'In review' : 'Waiting', tone: 'accent' }
}
