// VT-11, SE-1, SE-2, I3, I4, I6, I8, I14, ADR 0027: what a person is told.
//
// A notification is a read of the log, not a second record. The outbox entries
// of an event already say whom it concerns and why, because each one is a
// message to a person; the list in the product shows the same entries under the
// same ids. The answers to a person's own request before the last one have no
// message, and they come from the event itself. Every function is pure (I6).

import { COMPLETED_NOTIFICATION, ENDED_NOTIFICATION, STEP_COMPLETED } from './action.js'
import { MENTION_EMAIL } from './comments.js'
import { configOperation, configType } from './config.js'
import { STEP_DECIDED } from './decide.js'
import type { ActorId, Event, Log, Operation, OperationDeps } from './operation.js'
import { outboxOfEvent } from './outbox.js'
import { partsIn } from './parts.js'
import { ABSENCE_OVER, STAND_IN_GONE, STAND_IN_STARTED } from './period.js'
import { ESCALATION_EMAIL, REMINDER_EMAIL } from './reminders.js'
import { UNROUTABLE_ALERT } from './routing.js'
import { SENT_BACK_NOTIFICATION } from './sendBack.js'
import { ASSIGNMENT_EMAIL } from './submission.js'
import { TAKEOVER_NOTIFICATION } from './takeover.js'
import { TASK_REASSIGNED, UNDO_NOTIFICATION } from './undo.js'
import { WITHDRAW_CANCEL_NOTIFICATION } from './withdraw.js'

/** The kinds of notification, in the order that the settings show them. */
export const NOTIFICATION_KINDS = [
  'assigned',
  'reassigned',
  'returned',
  'mentioned',
  'decided',
  'completed',
  'reminder',
  'overdue',
  'closed',
  'unroutable',
  'stand-in',
] as const
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]

/** The kind of each message to a person (SE-2). */
const KIND_OF_EFFECT: Readonly<Record<string, NotificationKind>> = {
  [ASSIGNMENT_EMAIL]: 'assigned',
  [TAKEOVER_NOTIFICATION]: 'reassigned',
  [SENT_BACK_NOTIFICATION]: 'returned',
  [MENTION_EMAIL]: 'mentioned',
  [ENDED_NOTIFICATION]: 'decided',
  [COMPLETED_NOTIFICATION]: 'completed',
  [REMINDER_EMAIL]: 'reminder',
  [ESCALATION_EMAIL]: 'overdue',
  [WITHDRAW_CANCEL_NOTIFICATION]: 'closed',
  [UNDO_NOTIFICATION]: 'closed',
  [UNROUTABLE_ALERT]: 'unroutable',
  [STAND_IN_STARTED]: 'stand-in',
  [ABSENCE_OVER]: 'stand-in',
  [STAND_IN_GONE]: 'stand-in',
}

/** The kind of the message `effect` that an event of type `eventType` caused, or undefined for no message to a person. */
export function kindOfMessage(effect: string, eventType: string): NotificationKind | undefined {
  if (effect === ASSIGNMENT_EMAIL && eventType === TASK_REASSIGNED) return 'reassigned'
  return Object.hasOwn(KIND_OF_EFFECT, effect) ? KIND_OF_EFFECT[effect] : undefined
}

/** The kinds that already say to a starter what came of their request. */
const ANSWERS: ReadonlySet<NotificationKind> = new Set(['decided', 'completed', 'returned'])

/** One thing that one person is told. */
export type Notification = {
  /** The id of the outbox row for a message; the same event always gives the same id (I3). */
  readonly id: string
  readonly to: ActorId
  readonly kind: NotificationKind
  readonly event: Event
  readonly instanceId: string
  readonly step?: string
  /** The person whose task it is, when the reader stands in for them (AS-8). */
  readonly standsFor?: ActorId
  /** The parts of the step that it is about (WF-6): whose people decided, or whom it waits for. */
  readonly parts?: readonly string[]
  /** The decision was the last one that these parts needed, so the part itself has approved. */
  readonly approved?: true
  readonly outcome?: string
  readonly result?: string
  /**
   * What the message says to the person in the words of somebody, or the reason
   * that every reader of the request reads. A comment that only the event
   * carries is not in it, because not everyone reads that one (VT-3).
   */
  readonly comment?: string
}

/** What the fold of the log knows when an event arrives. */
export type NotificationContext = {
  /** Who started a request. */
  readonly starterOf: (instanceId: string) => ActorId | undefined
  /** The request of an earlier event, for an undo that names the event alone. */
  readonly instanceAt: (seq: number) => string | undefined
}

/** What one event tells people (I4). */
export function notificationsOf(
  event: Event,
  context: NotificationContext
): readonly Notification[] {
  const { payload } = event
  const own =
    text(payload.instanceId) ??
    (typeof payload.eventId === 'number' ? context.instanceAt(payload.eventId) : undefined)
  const told: Notification[] = []
  for (const [index, entry] of outboxOfEvent(event).entries()) {
    const kind = kindOfMessage(entry.operation, event.type)
    const to = text(entry.payload.to)
    // The start of an absence is about no request, and an alert in it names one.
    const instanceId = own ?? text(entry.payload.instance)
    if (kind === undefined || to === undefined || instanceId === undefined) continue
    // One event says one thing once, also when two targets name the same person.
    // A decision in the place of somebody, in another part, is another thing (AS-8, WF-6).
    const standsFor = text(entry.payload.standsFor)
    const same = (one: Notification): boolean =>
      one.to === to &&
      one.kind === kind &&
      one.instanceId === instanceId &&
      one.standsFor === standsFor
    if (told.some(same)) continue
    told.push({
      id: `${event.operationId}:${index}`,
      to,
      kind,
      event,
      instanceId,
      ...facts(event, entry.payload),
    })
  }
  if (own === undefined) return told
  const instanceId = own
  const starter = context.starterOf(instanceId)
  const answered = event.type === STEP_COMPLETED || event.type === STEP_DECIDED
  if (
    answered &&
    starter !== undefined &&
    starter !== event.actor &&
    !told.some((one) => one.to === starter && ANSWERS.has(one.kind))
  ) {
    const finished = event.type === STEP_COMPLETED && payload.done === true
    told.push({
      id: `${event.operationId}:starter`,
      to: starter,
      kind: finished ? 'completed' : 'decided',
      event,
      instanceId,
      ...facts(event, {}),
    })
  }
  return told
}

/**
 * A notification as its person may read it (I8, ADR 0021), or undefined when the
 * event behind it is absent for them. `read` answers an event as they may read
 * it. The comment of a decision shows only when it is still in that.
 */
export function readableNotification(
  one: Notification,
  read: (event: Event) => Event | undefined
): Notification | undefined {
  const event = read(one.event)
  if (event === undefined) return undefined
  const note = text(event.payload.comment)
  return { ...one, event, ...(one.comment === undefined && note ? { comment: note } : {}) }
}

function facts(event: Event, message: Readonly<Record<string, unknown>>) {
  const { payload } = event
  const step = text(message.step) ?? text(payload.step)
  const parts = partsIn(message) ?? partsIn(payload)
  const approved = Array.isArray(payload.approvedParts) && payload.approvedParts.length > 0
  const outcome = text(payload.outcome)
  const result = text(payload.result)
  const comment = text(message.comment) ?? text(message.reason) ?? text(payload.reason)
  const standsFor = text(message.standsFor)
  return {
    ...(step === undefined ? {} : { step }),
    ...(standsFor === undefined ? {} : { standsFor }),
    ...(parts === undefined ? {} : { parts }),
    ...(approved ? { approved: true as const } : {}),
    ...(outcome === undefined ? {} : { outcome }),
    ...(result === undefined ? {} : { result }),
    ...(comment === undefined ? {} : { comment }),
  }
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** How a person wants to hear of one kind. */
export type NotificationChoice = { readonly inApp: boolean; readonly email: boolean }
export type NotificationChoices = Readonly<Record<NotificationKind, NotificationChoice>>

/** The kinds that an email exists for: the ones that a message causes (SE-2). */
const WITH_EMAIL: ReadonlySet<NotificationKind> = new Set(Object.values(KIND_OF_EFFECT))

export function hasEmail(kind: NotificationKind): boolean {
  return WITH_EMAIL.has(kind)
}

/** A request that reached nobody always shows in the product, so that no routing loss is silent (I10). */
export function isRequired(kind: NotificationKind): boolean {
  return kind === 'unroutable'
}

/** The kinds that only an email tells, because they are about no request: the inbox shows the rest. */
export function hasProductNotice(kind: NotificationKind): boolean {
  return kind !== 'stand-in'
}

/** The event type of a person's settings (I14), and the name of this one. */
export const SETTING_CHANGE_TYPE = configType('setting')
const NOTIFICATION_SETTING = 'notifications'

/** Record how the actor wants to hear of some kinds (I14). */
export function changeNotificationChoices(
  choices: Partial<NotificationChoices>,
  actor: ActorId,
  deps: OperationDeps
): Operation {
  return configOperation(
    { kind: 'setting', actor, payload: { setting: NOTIFICATION_SETTING, choices } },
    deps
  )
}

/** What a person chose, over the default of both (I4). Only their own events count. */
export function notificationChoices(settings: Log, person: ActorId): NotificationChoices {
  const chosen = Object.fromEntries(
    NOTIFICATION_KINDS.map((kind) => [
      kind,
      { inApp: hasProductNotice(kind), email: hasEmail(kind) },
    ])
  ) as Record<NotificationKind, NotificationChoice>
  for (const event of settings) {
    const { setting, choices } = event.payload
    if (event.type !== SETTING_CHANGE_TYPE || event.actor !== person) continue
    if (setting !== NOTIFICATION_SETTING || typeof choices !== 'object' || choices === null)
      continue
    for (const kind of NOTIFICATION_KINDS) {
      const choice = (choices as Partial<NotificationChoices>)[kind]
      if (choice !== undefined) chosen[kind] = choice
    }
  }
  return chosen
}
