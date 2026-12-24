// Issue #290, VT-1, VT-2, VT-3, VT-5: how the interface puts a read into
// words. Pure functions: the caller passes the time and the names (I6), and
// the server already decided everything a sentence states (A9).

import { type InstanceView, RequestRefused } from '../client/client.js'

/**
 * The status line of an instance in plain language (VT-3, S14, #269): where
 * the request is, whether the step waits to be opened or is in progress and
 * by whom, a close with its reason, or done. The engine's status decides;
 * the page only phrases it, with the display name when the read carries one.
 */
export function statusLine(view: InstanceView): string {
  const { status } = view
  const total = status.totalSteps
  const position = `Step ${status.step} of ${total}`
  if (status.state === 'draft') return 'Draft, not submitted yet.'
  if (status.state === 'done') {
    const { ended } = view
    if (ended === undefined) return `Done: all ${total} steps completed.`
    const who = ended.by === undefined ? '' : ` by ${nameOf(ended.by, view.names)}`
    const why = ended.comment === undefined ? '' : `: ${ended.comment}`
    return `${resultLabel(ended.result)}${who} at ${humanize(ended.step)}${why}`
  }
  if (status.state === 'withdrawn' || status.state === 'cancelled') {
    const who = view.closedBy === undefined ? '' : ` by ${nameOf(view.closedBy, view.names)}`
    const label = status.state === 'withdrawn' ? 'Withdrawn' : 'Cancelled'
    const reason =
      view.closeReason === undefined || view.closeReason === '' ? '' : `: ${view.closeReason}`
    return `${label}${who}${reason}`
  }
  const step = status.currentStep ?? 'the next step'
  if (status.queue !== undefined) {
    return `${position}: ${step} is unroutable, waiting in the Unroutable queue.`
  }
  // A group step has deciders and no holder (AS-7).
  const group = groupOf(view.tracker.find((entry) => entry.key === status.currentStep))
  if (group !== undefined) {
    return `${position}: ${step} has ${group.approvals} of ${group.required} approvals.`
  }
  if (status.holder === undefined) return `${position}: ${step} is waiting to be opened.`
  return `${position}: ${step} is opened, in progress by ${nameOf(status.holder, view.names)}.`
}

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
  return `Completed: ${outcome}`
}

/**
 * A time as a day in plain words (VT-2, S12): "today", "tomorrow", the
 * weekday within a week, else the date. The absolute time stays in the
 * element's `datetime` and tooltip.
 */
export function dayLabel(at: number, now: number): string {
  const day = 86_400_000
  const startOf = (time: number): number => {
    const date = new Date(time)
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  }
  const days = Math.round((startOf(at) - startOf(now)) / day)
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days === -1) return 'yesterday'
  const weekday = new Date(at).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })
  if (days > 1 && days < 7) return weekday
  if (days < -1 && days > -7) return `last ${weekday}`
  return new Date(at).toISOString().slice(0, 10)
}

/** The plain-language label of one tracker state (VT-2, S14). */
const TRACKER_STATES: Readonly<Record<string, string>> = {
  'not-reached': 'not reached',
  unopened: 'waiting to be opened',
  opened: 'opened',
  completed: 'completed',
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
  'instance.submitted@1': 'submitted',
  'step.claimed@1': 'claimed',
  'step.decided@1': 'decided',
  'step.completed@1': 'completed',
  'step.sent-back@1': 'sent back',
  'step.skipped@1': 'skipped',
  'step.taken-over@1': 'took over',
  'task.released@1': 'released',
  'task.reassigned@1': 'reassigned',
  'timer.fired@1': 'timer fired',
  'instance.withdrawn@1': 'withdrew',
  'instance.cancelled@1': 'cancelled',
  'instance.undone@1': 'reopened',
  'event.undone@1': 'undid an action',
  'connector.called@1': 'connector called',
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
    targets: (Array.isArray(step.targets) ? step.targets.filter(isRecord) : []).map((target) =>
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
  if (kind === 'team') return `Team ${id}`
  return names[id] ?? names[`user:${id}`] ?? nameOf(id).replace(/^user:/, '')
}

/** One decision on a group step (AS-7). */
export interface Decided {
  readonly actor: string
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
  const { required, approves, decisions, pending } = (step ?? {}) as Record<string, unknown>
  if (typeof required !== 'number') return undefined
  const made = (Array.isArray(decisions) ? decisions : []) as readonly Decided[]
  return {
    required,
    decisions: made,
    approvals: made.filter((entry) => approves === undefined || entry.outcome === approves).length,
    pending: (Array.isArray(pending) ? pending : []) as readonly string[],
  }
}
