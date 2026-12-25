// Issue #290, VT-1, VT-2, VT-3, VT-5: how the interface puts a read into
// words. Pure functions: the caller passes the time and the names (I6), and
// the server already decided everything a sentence states (A9).

import { RequestRefused } from '../client/client.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The display name of a principal when the read carries one (ID-4, VT-3), else
 * its id. A directory id without a name shows its first part only.
 */
export function nameOf(id: string, names?: Readonly<Record<string, string>>): string {
  return names?.[id] ?? (UUID.test(id) ? id.slice(0, 8) : id)
}

/** What a message is for, in words (SE-2): "Task assigned", "Reminder", else the effect. */
export function mailLabel(effect: string): string {
  const labels: Readonly<Record<string, string>> = {
    'send-assignment': 'Task assigned',
    'send-sent-back': 'Sent back',
    'send-completed': 'Completed',
    'send-ended': 'Ended by an outcome',
    'send-reminder': 'Reminder',
    'send-escalation': 'Escalation',
    'send-unroutable': 'Unroutable',
    'send-takeover': 'Taken over',
    'send-withdrawn-cancelled': 'Withdrawn or cancelled',
    'send-undone': 'Undone',
    'send-mention': 'Named in a comment',
  }
  return labels[effect] ?? effect
}

/** The result of an outcome that ended a submission (ADR 0018), as people read it. */
export function resultLabel(result: string): string {
  return result === 'rejected' ? 'Rejected' : `Ended: ${humanize(result).toLowerCase()}`
}

/** What the notification says for one outcome (S16): "Approved", "Rejected", "Sent back", or the outcome. */
export function outcomeLabel(outcome: string): string {
  if (outcome === 'approve') return 'Approved'
  if (outcome === 'reject') return 'Rejected'
  if (outcome === 'send_back') return 'Sent back'
  return `Completed: ${humanize(outcome)}`
}

/** The options of a locale format; `locale` is the reader's own unless a test names one. */
type Style = Intl.DateTimeFormatOptions

const clock = (at: number, style: Style, locale?: string): string =>
  new Date(at).toLocaleString(locale, style)

/** A date as people write it: "Dec 14", with the year only when it is another one. */
export function shortDate(at: number, now: number, locale?: string): string {
  const other = new Date(at).getFullYear() !== new Date(now).getFullYear()
  return clock(
    at,
    { month: 'short', day: 'numeric', ...(other ? { year: 'numeric' } : {}) },
    locale
  )
}

/** The exact time in the reader's own zone, for a tooltip or a tap. */
export function exactTime(at: number, locale?: string): string {
  return clock(at, { dateStyle: 'medium', timeStyle: 'short' }, locale)
}

/** That a change reached the server long after its own time, or nothing (I14). */
export function lateWords(entry: { readonly receivedAt?: number }, locale?: string): string {
  return entry.receivedAt === undefined
    ? ''
    : `made offline, received ${exactTime(entry.receivedAt, locale)}`
}

/** A stored day (`2026-12-29`) as people write it; any other text stays as it is. */
export function dateValue(value: string, now: number, locale?: string): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (day === null) return value
  return shortDate(
    new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime(),
    now,
    locale
  )
}

/** An amount with its two decimals and the reader's own separators. */
export function moneyValue(value: number, locale?: string): string {
  return value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/**
 * A time as a day in plain words (VT-2, S12): "today", "tomorrow", the
 * weekday within the next week, else the date, all in the reader's zone. The
 * absolute time stays in the element's `datetime` and tooltip.
 */
export function dayLabel(at: number, now: number, locale?: string): string {
  const startOf = (time: number): number => new Date(time).setHours(0, 0, 0, 0)
  const days = Math.round((startOf(at) - startOf(now)) / 86_400_000)
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days === -1) return 'yesterday'
  if (days > 1 && days < 7) return clock(at, { weekday: 'long' }, locale)
  return shortDate(at, now, locale)
}

/** The plain-language label of one tracker state (VT-2, S14). */
const TRACKER_STATES: Readonly<Record<string, string>> = {
  'not-reached': 'not reached yet',
  unopened: 'waiting',
  opened: 'in progress',
  completed: 'done',
  skipped: 'skipped',
  'sent-back': 'sent back',
}

/** The plain-language state that the tracker shows (VT-2, S14). */
export function trackerLabel(state: string): string {
  return TRACKER_STATES[state] ?? state
}

/**
 * The relative label of a due time (VT-2, S14): how long remains until the
 * deadline, or how long it is past. The server read carries the absolute
 * `dueAt`; the page compares it with its own clock and keeps the absolute time
 * in the tooltip and the `datetime` attribute.
 */
export function relativeDue(dueAt: number, now: number): string {
  const delta = dueAt - now
  const label = durationLabel(Math.abs(delta))
  return delta < 0 ? `overdue by ${label}` : `due in ${label}`
}

/**
 * How late a finished step was done (VT-2): "2 days late". A step that was
 * done in time says nothing, and so does one whose end is not known.
 */
export function lateness(
  dueAt: number | undefined,
  doneAt: number | undefined
): string | undefined {
  if (dueAt === undefined || doneAt === undefined || doneAt <= dueAt) return undefined
  return `${durationLabel(doneAt - dueAt)} late`
}

/** A coarse duration in plain words: seconds, minutes, hours or days. */
function durationLabel(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000)
  if (seconds < 60) return durationUnit(seconds, 'second')
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return durationUnit(minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (hours < 24) return durationUnit(hours, 'hour')
  return durationUnit(Math.round(hours / 24), 'day')
}

/** One duration unit with its singular or plural noun. */
function durationUnit(value: number, noun: string): string {
  const amount = Math.max(1, value)
  return `${amount} ${noun}${amount === 1 ? '' : 's'}`
}

/** The plain-language label of one timeline event (S15, VT-5). */
const TIMELINE_TYPES: Readonly<Record<string, string>> = {
  'instance.started@1': 'started a draft',
  'draft.edited@1': 'edited the draft',
  'instance.submitted@1': 'sent it',
  'step.claimed@1': 'claimed it',
  'step.decided@1': 'decided',
  'step.completed@1': 'finished',
  'step.sent-back@1': 'sent it back',
  'step.skipped@1': 'skipped a step',
  'step.taken-over@1': 'took over',
  'task.released@1': 'gave it back',
  'task.reassigned@1': 'gave it to someone else',
  'task.prepared@1': 'prepared a decision',
  'task.prepared-dismissed@1': 'set aside a prepared decision',
  'timer.fired@1': 'sent a reminder',
  'instance.withdrawn@1': 'withdrew it',
  'instance.cancelled@1': 'cancelled it',
  'instance.undone@1': 'reopened it',
  'event.undone@1': 'undid an action',
  'comment.added@1': 'commented',
  'comment.corrected@1': 'corrected a comment',
  'connector.called@1': 'called a connector',
  'connector.retried@1': 'sent a call again',
  'config.definition.changed@1': 'changed the form',
  'config.definition.published@1': 'published the form',
  'config.flow.title@1': 'changed the title',
  'config.grant.changed@1': 'changed access',
  'config.team.changed@1': 'changed a team',
  'config.connector.changed@1': 'changed a connector',
  'config.template.changed@1': 'changed an email template',
}

/** The plain-language label of one timeline entry (S15, VT-5). */
export function timelineLabel(type: string): string {
  return TIMELINE_TYPES[type] ?? type
}

/**
 * The server's reason for a refusal, or the plain message of another error. The
 * engine names its module and its requirement for a developer; a person reads
 * the sentence between them.
 */
export function reasonOf(error: unknown): string {
  if (!(error instanceof RequestRefused)) return messageOf(error)
  const text = error.error
    .replace(/\s*\((?:[A-Z]{1,3}-?\d+(?:,\s*)?)+\)/g, '')
    .replace(/^(?:step [\w-]+|instance|flow|teams?|grants?|submission|action|undo): /, '')
  return text === '' ? error.error : text[0].toUpperCase() + text.slice(1)
}

/** The wait before a takeover in plain language (S10, AS-3). */
export function remainingLabel(milliseconds: number): string {
  const seconds = Math.ceil(milliseconds / 1000)
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`
  const minutes = Math.ceil(seconds / 60)
  return `${minutes} minute${minutes === 1 ? '' : 's'}`
}

/** The message of an unknown error. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A key as a person reads it: "dept-chair" is "Dept chair". */
export function humanize(key: string): string {
  const words = key.replace(/[_-]+/g, ' ').trim()
  return words === '' ? key : words[0].toUpperCase() + words.slice(1)
}

/** One step of a published definition, as a route shows it. */
export interface RouteStep {
  readonly key: string
  readonly name: string
  readonly targets: readonly string[]
  /** Whether a condition may skip the step (FM-5). */
  readonly conditional: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The route that a definition declares (WF-1), in order. The outline shows
 * who each step is for; only the engine resolves it (A9).
 */
export function routeOf(
  definition: Readonly<Record<string, unknown>> | undefined,
  names: Readonly<Record<string, string>> = {}
): readonly RouteStep[] {
  const steps = Array.isArray(definition?.steps) ? definition.steps.filter(isRecord) : []
  const labels: Record<string, string> = {}
  for (const step of steps) {
    const groups = Array.isArray(step.sections) ? step.sections.filter(isRecord) : [step]
    for (const group of groups) {
      for (const field of Array.isArray(group.fields) ? group.fields.filter(isRecord) : []) {
        if (typeof field.label === 'string') labels[String(field.key)] = field.label
      }
    }
  }
  return steps.map((step) => ({
    key: String(step.key),
    name: humanize(String(step.key)),
    // A step with parts is for them (WF-6): "Legal", "Finance".
    targets: Array.isArray(step.parts)
      ? step.parts
          .filter(isRecord)
          .map((part) => (typeof part.label === 'string' ? part.label : humanize(String(part.key))))
      : (Array.isArray(step.targets) ? step.targets.filter(isRecord) : []).map((target) =>
          describeTarget(target, names, labels)
        ),
    conditional: step.skipWhen !== undefined,
  }))
}

/** Who a target names (AS-1), in words. */
export function describeTarget(
  target: Readonly<Record<string, unknown>>,
  names: Readonly<Record<string, string>> = {},
  labels: Readonly<Record<string, string>> = {}
): string {
  if (target.starter !== undefined) return 'The person who starts it'
  const [kind, value] = Object.entries(target)[0] ?? ['', '']
  const id = String(value)
  if (kind === 'field') return `The person in "${labels[id] ?? humanize(id)}"`
  if (kind === 'manager-of') {
    return id === 'starter'
      ? "The starter's manager"
      : `The manager of the person in "${labels[id.replace(/^field:/, '')] ?? humanize(id.replace(/^field:/, ''))}"`
  }
  if (kind === 'group')
    return names[`group:${id}`] ?? names[id] ?? (UUID.test(id) ? 'A group' : `Group ${id}`)
  if (kind === 'team') return `${humanize(id)} team`
  return names[id] ?? names[`user:${id}`] ?? nameOf(id).replace(/^user:/, '')
}

/** One decision on a group step (AS-7). */
export interface Decided {
  readonly actor: string
  /** For whom it is, when somebody stood in for them (AS-8). */
  readonly standsFor?: string
  readonly outcome: string
  readonly comment?: string
  readonly at?: number
}

/** Who decided a group step and who has not (AS-7). */
export interface GroupStep {
  readonly required: number
  readonly approvals: number
  readonly decisions: readonly Decided[]
  readonly pending: readonly string[]
}

/** The group part of a tracker step, or undefined on a step one person completes. */
export function groupOf(step: object | undefined): GroupStep | undefined {
  const { required, approves, decisions, pending, parts } = (step ?? {}) as Record<string, unknown>
  if (typeof required !== 'number') return undefined
  const made = (Array.isArray(decisions) ? decisions : []) as readonly Decided[]
  return {
    required,
    decisions: made,
    // With parts, the step counts the parts that approved and not their people (WF-6).
    approvals: Array.isArray(parts)
      ? parts.filter((part) => isRecord(part) && part.state === 'approved').length
      : made.filter((entry) => approves === undefined || entry.outcome === approves).length,
    pending: (Array.isArray(pending) ? pending : []) as readonly string[],
  }
}

/** What a condition names: the label of each field and its control, by key. */
export type FieldWords = ReadonlyMap<string, { readonly label: string; readonly control?: string }>

/** The labels and controls of every field a definition holds. */
export function fieldWords(
  definition: Readonly<Record<string, unknown>> | undefined
): Map<string, { label: string; control?: string; currency?: string }> {
  const words = new Map<string, { label: string; control?: string; currency?: string }>()
  const steps = Array.isArray(definition?.steps) ? definition.steps.filter(isRecord) : []
  for (const step of steps) {
    const groups = Array.isArray(step.sections) ? step.sections.filter(isRecord) : [step]
    for (const field of groups.flatMap((group) =>
      Array.isArray(group.fields) ? group.fields.filter(isRecord) : []
    )) {
      const key = String(field.key)
      words.set(key, {
        label: typeof field.label === 'string' ? field.label : humanize(key),
        ...(typeof field.control === 'string' ? { control: field.control } : {}),
        ...(typeof field.currency === 'string' ? { currency: field.currency } : {}),
      })
    }
  }
  return words
}

const COMPARED: Readonly<Record<string, string>> = {
  '==': 'is',
  '===': 'is',
  '!=': 'is not',
  '!==': 'is not',
  '<': 'is under',
  '<=': 'is at most',
  '>': 'is over',
  '>=': 'is at least',
  in: 'is one of',
}

/** A condition (FM-5) as a person says it: "Hands on is No and Total is at most 5,000.00". */
export function conditionWords(tree: unknown, fields: FieldWords, locale?: string): string {
  if (!isRecord(tree)) return 'its condition applied'
  if (typeof tree.ts === 'string') {
    return typeof tree.label === 'string' ? tree.label : 'its rule said so'
  }
  const [op, body] = Object.entries(tree)[0] ?? ['', undefined]
  const items = Array.isArray(body) ? body : [body]
  if (op === 'and' || op === 'or') {
    return items
      .map((item) => {
        const words = conditionWords(item, fields, locale)
        return items.length > 1 && isRecord(item) && ('and' in item || 'or' in item)
          ? `(${words})`
          : words
      })
      .join(` ${op} `)
  }
  if (op === '!') return `not (${conditionWords(items[0], fields, locale)})`
  const verb = COMPARED[op]
  const [left, right] = items
  const key = isRecord(left) && typeof left.var === 'string' ? left.var : undefined
  if (verb === undefined || key === undefined) return 'its condition applied'
  const field = fields.get(key)
  const control = field?.control
  const said = (value: unknown): string => {
    if (typeof value === 'boolean') return value ? 'Yes' : 'No'
    if (typeof value === 'number') {
      return control === 'money' ? moneyValue(value, locale) : value.toLocaleString(locale)
    }
    if (value === 'yes' || value === 'no') return humanize(value)
    return Array.isArray(value) ? value.map(said).join(', ') : String(value)
  }
  const label = field?.label ?? humanize(key)
  // A label that asks is answered: "Is it urgent? No".
  if (verb === 'is' && label.endsWith('?')) return `${label} ${said(right)}`
  return `${label} ${verb} ${said(right)}`
}

/** Names as a list in a sentence, the reader last: "Owen Trask or you". */
export function namesOr(
  people: readonly { readonly id: string; readonly displayName: string }[],
  reader: string,
  more = 0,
  word = 'or'
): string {
  const names = people.filter((person) => person.id !== reader).map((person) => person.displayName)
  if (names.length < people.length) names.push('you')
  if (names.length + more > 3) {
    // The reader is what the reader looks for, so "you" stays in a long list.
    const kept = names.includes('you') ? ['you'] : names.slice(0, 1)
    const rest = names.length + more - kept.length
    return `${kept.join(', ')} ${word} ${rest} others`
  }
  if (more > 0) names.push(`${more} other${more === 1 ? '' : 's'}`)
  const last = names.pop() ?? ''
  return names.length === 0 ? last : `${names.join(', ')} ${word} ${last}`
}

const SUFFIX = /^(jr|sr|ii|iii|iv|phd|md|esq)$/
/**
 * The name that gives a person their initials: without a remark in brackets, a
 * title in front, and what follows a comma or names a generation.
 */
export function givenName(name: string): string {
  const said = name
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/,.*$/, '')
    .trim()
  const words = said.replace(/^(dr|prof|mr|mrs|ms|mx)\.?\s+(?=\S)/i, '').split(/\s+/)
  while (words.length > 1 && SUFFIX.test((words.at(-1) ?? '').replaceAll('.', '').toLowerCase())) {
    words.pop()
  }
  return words.join(' ') || name
}
