// I8, VT-3, VT-4, VT-8, FM-3, ADR 0021: the events of the log as one person may
// read them. The log read, the timeline, the change feed, the state, the PDF
// and the realtime channel all pass this function, so none of them says more
// than the read of the submission. The log itself is never touched (I4). The
// functions are pure and deterministic (I6).

import { ABSENCE_CHANGE_TYPE, managesAbsences } from './absence.js'
import { authorize, type Grant } from './authorize.js'
import {
  COMMENT_ADDED,
  COMMENT_CORRECTED,
  commentsOf,
  decides,
  isRestricted,
  readableOf,
} from './comments.js'
import { FILE_REDACTED } from './files.js'
import { publishedByHash } from './flow.js'
import { instanceOf, type ProjectedInstance } from './instances.js'
import type { ActorId, Event, Log } from './operation.js'
import { isPreparation } from './prepare.js'
import { standingOf, standingsOf } from './standing.js'
import { mayRead, readsNoteOf, type StatusContext } from './status.js'
import { DRAFT_EDITED, INSTANCE_STARTED } from './submission.js'
import { fieldReader, readsWholeFlow } from './visibility.js'

type Payload = Readonly<Record<string, unknown>>

/** What one person may read of one instance. */
type Rights = {
  /** Whether they may read the instance; false for one who reads the log for the audit only. */
  readonly may: boolean
  /** Whether they read every step of it (AC-1). */
  readonly whole: boolean
  readonly starts: boolean
  readonly decides: boolean
  readonly field: (key: string) => boolean
  readonly note: (event: Event) => boolean
  readonly comments: ReadonlySet<string>
  /** Whether they could take the task of a step (AG-4), or that of one part of it (WF-6). */
  readonly takes: (step: unknown, part: unknown) => boolean
}

const NOTHING: Rights = {
  may: false,
  whole: false,
  starts: false,
  decides: false,
  field: () => false,
  note: () => false,
  comments: new Set(),
  takes: () => false,
}

/**
 * The events as one person may read them (I8). The caller has decided which
 * events the person reads at all; this takes out what they may not see of them:
 *
 * - A comment for the people who decide, and a comment about a field that no
 *   step shows the person, are absent (VT-8).
 * - A value and a signature stay when a step shows the field to the person.
 * - What the starter typed into a draft stays theirs (ADR 0014); the submit
 *   holds what they sent.
 * - A redaction says of which file and why to the readers of the field.
 * - A prepared decision is absent for everybody but the people who could take
 *   the task. An administrator learns that it exists, for the audit, and not
 *   what it says (AG-4).
 * - The comment of a decision or a send back stays for the readers of the note
 *   (VT-3).
 * - The note and the reason of an absence stay for the two people and for the
 *   administrators (AS-8).
 * - The side effects hold values and comments, so only a reader of the whole
 *   flow gets them.
 *
 * `log` is the whole log, and `refresh` reads the live targets as the caller's
 * own read does (AS-4).
 */
export function readableEvents(
  events: readonly Event[],
  actor: ActorId,
  log: Log,
  grants: readonly Grant[],
  refresh: (instance: ProjectedInstance) => ProjectedInstance = (instance) => instance
): readonly Event[] {
  const shown = readerOfEvents(actor, log, grants, refresh)
  return events.flatMap((event) => shown(event) ?? [])
}

/**
 * The same for one event at a time, for a caller that reads a few of many: the
 * event as the person may read it, or undefined when it is absent for them.
 */
export function readerOfEvents(
  actor: ActorId,
  log: Log,
  grants: readonly Grant[],
  refresh: (instance: ProjectedInstance) => ProjectedInstance = (instance) => instance
): (event: Event) => Event | undefined {
  const known = new Map<string, Rights>()
  const audits = authorize(grants, 'org.grants', 'org')
  const rightsOn = (id: string): Rights => {
    let rights = known.get(id)
    if (rights === undefined) {
      rights = rightsOf(actor, id, log, grants, refresh)
      known.set(id, rights)
    }
    return rights
  }
  return (event) => {
    const { instanceId } = event.payload
    if (event.type === ABSENCE_CHANGE_TYPE) return shownAbsence(event, actor, grants)
    if (typeof instanceId !== 'string') return event
    const rights = rightsOn(instanceId)
    if (isPreparation(event.type)) return shownPreparation(event, actor, rights, audits)
    if (isAbsent(event, actor, rights)) return undefined
    const payload = shownPayload(event, rights)
    return payload === event.payload ? event : { ...event, payload }
  }
}

/**
 * What a person wrote about an absence, to the stand-in or to the
 * administrators, stays with the two people and with the administrators (AS-8).
 */
function shownAbsence(event: Event, actor: ActorId, grants: readonly Grant[]): Event {
  const { person, standIn } = event.payload
  if (person === actor || standIn === actor || managesAbsences(grants)) return event
  return { ...event, payload: without(event.payload, ['note', 'reason']) }
}

function rightsOf(
  actor: ActorId,
  id: string,
  log: Log,
  grants: readonly Grant[],
  refresh: (instance: ProjectedInstance) => ProjectedInstance
): Rights {
  const recorded = instanceOf(log, id)
  const definition =
    recorded === undefined
      ? undefined
      : publishedByHash(log, recorded.definitionVersion)?.definition
  if (recorded === undefined || definition === undefined) return NOTHING
  const instance = refresh(recorded)
  const context: StatusContext = { flow: instance.flow, definition, log, grants }
  const may = mayRead(actor, instance, context)
  const standsOn = standingOf(instance, actor) === undefined ? undefined : instance.currentStep
  return {
    may,
    whole: may && readsWholeFlow(context),
    starts: actor === instance.starter,
    decides: decides(actor, instance, context),
    field: fieldReader(actor, instance, context),
    note: (event) => may && readsNoteOf(actor, event, context, instance.starter, standsOn),
    comments: new Set(
      (may ? readableOf(actor, commentsOf(log, id), instance, context) : []).map(({ id }) => id)
    ),
    takes: (step, part) =>
      may &&
      ((instance.holder === actor && instance.currentStep === step) ||
        (instance.currentStep === step &&
          standingsOf(instance, actor).some((one) => one.part === part)) ||
        instance.assignees.some(
          (entry) => entry.step === step && entry.part === part && entry.members.includes(actor)
        )),
  }
}

/** Whether there can be a person who reads the instance and does not learn that the event exists. */
export function mayBeAbsent(event: Event): boolean {
  return (
    isRestricted(event) ||
    event.type === COMMENT_ADDED ||
    event.type === COMMENT_CORRECTED ||
    isPreparation(event.type)
  )
}

/** A prepared decision, or that somebody set one aside, as one person may read it (AG-4). */
function shownPreparation(
  event: Event,
  actor: ActorId,
  rights: Rights,
  audits: boolean
): Event | undefined {
  const { payload } = event
  const { instanceId, step, part, basis, values, because } = payload
  if (!rights.takes(step, part) && !(rights.may && event.actor === actor)) {
    return audits ? { ...event, payload: { instanceId, step } } : undefined
  }
  if (rights.whole) return event
  return {
    ...event,
    payload: {
      ...payload,
      ...(isRecord(basis) ? { basis: only(basis, rights.field) } : {}),
      ...(isRecord(values) ? { values: only(values, rights.field) } : {}),
      ...(Array.isArray(because)
        ? {
            because: because.filter(
              (reason) => typeof reason.field !== 'string' || rights.field(reason.field)
            ),
          }
        : {}),
    },
  }
}

/** Whether the person does not even learn that the event exists. */
function isAbsent(event: Event, actor: ActorId, rights: Rights): boolean {
  if (!mayBeAbsent(event)) return false
  if (isRestricted(event) && event.actor !== actor && !rights.decides) return true
  if (!rights.may) return false
  if (event.type === COMMENT_ADDED) return !rights.comments.has(event.operationId)
  return event.type === COMMENT_CORRECTED && !rights.comments.has(String(event.payload.corrects))
}

/** The payload without what the person may not read; the same object when they may read all of it. */
function shownPayload(event: Event, rights: Rights): Payload {
  const { payload } = event
  const change: Record<string, unknown> = {}
  if (!rights.may) for (const key of ['text', 'about', 'mentions']) change[key] = undefined
  if (event.type === FILE_REDACTED && rights.may && !rights.field(String(payload.field))) {
    for (const key of ['field', 'file', 'reason']) change[key] = undefined
  }
  const noteHidden = typeof payload.comment === 'string' && !rights.note(event)
  if (noteHidden) change.comment = undefined
  if (!rights.whole) change.outbox = undefined
  else if (noteHidden && Array.isArray(payload.outbox)) {
    change.outbox = payload.outbox.map((entry) => ({
      ...entry,
      payload: without(entry.payload, ['comment']),
    }))
  }
  if (isRecord(payload.values)) {
    const drafted = event.type === DRAFT_EDITED || event.type === INSTANCE_STARTED
    if (drafted && !rights.starts) change.values = undefined
    else if (!rights.whole) change.values = only(payload.values, rights.field)
  }
  if (isRecord(payload.signatures) && !rights.whole) {
    change.signatures = Object.fromEntries(
      Object.entries(only(payload.signatures, rights.field)).map(([key, made]) => [
        key,
        isRecord(made) ? shownSignature(made, rights.field) : made,
      ])
    )
  }
  const touched = Object.keys(change).filter((key) => key in payload)
  if (touched.length === 0) return payload
  return without(
    { ...payload, ...only(change, (key) => key in payload) },
    touched.filter((key) => change[key] === undefined)
  )
}

/** A signature without the digests of fields that the person may not read: a short answer could be guessed. */
function shownSignature(made: Payload, field: (key: string) => boolean): Payload {
  if (!isRecord(made.covers) || Object.keys(made.covers).every(field)) return made
  return without({ ...made, covers: only(made.covers, field) }, ['hash'])
}

function only(record: Payload, keeps: (key: string) => boolean): Payload {
  return Object.fromEntries(Object.entries(record).filter(([key]) => keeps(key)))
}

function without(record: Payload, keys: readonly string[]): Payload {
  return only(record, (key) => !keys.includes(key))
}

function isRecord(value: unknown): value is Payload {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
