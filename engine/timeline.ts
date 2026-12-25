// Issue #52, S15, VT-5, VT-6, DF-6, I4, I6, I13, I14: the timeline and the
// change feed.
//
// S15: Dana investigates a problem. The timeline is a projection of the
// append-only log (I4), never a second store: the log is the one global order,
// and instance events and configuration changes share it (VT-5, S15). The
// change feed filters that projection by flow slug and by event type (VT-6),
// so a reader finds the cause. Every entry carries the actor of the change
// (I14), and a connector call shows its operation, its time and its outcome
// and never a response body (I13). The functions are pure and deterministic
// (I6): they read no clock, no random source and no I/O.

import {
  type About,
  type Audience,
  COMMENT_ADDED,
  COMMENT_CORRECTED,
  isRestricted,
  readAbout,
} from './comments.js'
import type { ActorId, Event, Log } from './operation.js'
import { isPreparation, type PreparedUse } from './prepare.js'
import { STEP_SENT_BACK } from './sendBack.js'
import { standsForOf } from './standing.js'
import { type AlreadySentEffect, EVENT_UNDONE, readAlreadySent, undoneSeqs } from './undo.js'

/** The event type of a recorded connector call (I13, S15). */
export const CONNECTOR_CALLED = 'connector.called@1'

/** The prefix of every configuration change (I14). */
const CONFIG_PREFIX = 'config.'

/**
 * Whether an event type is a configuration change (I14, VT-6). A configuration
 * change names its kind in the type, for example `config.definition.published@1`,
 * and the instance timeline keeps them apart from the instance's own events.
 */
export function isConfigChange(type: string): boolean {
  return type.startsWith(CONFIG_PREFIX)
}

/**
 * One connector call as the timeline shows it (I13): the operation that ran,
 * the time and the outcome. It never carries a response body.
 */
export type TimelineCall = {
  /** The connector operation that ran (I13). */
  readonly operation: string
  /** The time of the call, from the injected clock (I6). */
  readonly time: number
  /** What the call resulted in, an outcome and never a response body (I13). */
  readonly outcome: string
}

/**
 * One entry of the timeline (VT-5, S15). It is one event of the log, in the
 * one global order (I4): instance events and configuration changes share it,
 * so no two entries have an ambiguous order, and `seq` is the position.
 */
export type TimelineEntry = {
  /** The position of the event in the log, the one global order (I4). */
  readonly seq: number
  /** The time of the event, from the injected clock (I6). */
  readonly at: number
  /** When the server took it, when that was much later: a change made offline (I14). */
  readonly receivedAt?: number
  /** Who made the change (I14); absent for an occurrence that is not a change. */
  readonly actor?: ActorId
  /** The id of the agent through which the actor did it (AG-2). */
  readonly via?: string
  /** On a decision, the prepared one that it answers (AG-4). */
  readonly prepared?: PreparedUse
  /** The versioned event type (MVP.md 9.1). */
  readonly type: string
  /** The slug of the flow that the entry belongs to, when the event names one (VT-6). */
  readonly flow?: string
  /** The step key that the payload carries, when it carries one (VT-5, VT-6). */
  readonly step?: string
  /** The person that the actor stood in for (AS-8). */
  readonly standsFor?: ActorId
  /** The part of the step that the entry is about (WF-6); absent on a step without parts. */
  readonly part?: string
  /** The outcome of a completion or of a decision on a group step (WF-2, AS-7). */
  readonly outcome?: string
  /** The result, when the outcome ended the instance (ADR 0018). */
  readonly result?: string
  /** The comment that the payload carries, for a note or a send back (VT-5, VT-6). */
  readonly comment?: string
  /** Who reads a comment, when that is not everyone who reads the submission (VT-8). */
  readonly audience?: Audience
  /** The answer or the step that a comment points at (VT-8). */
  readonly about?: About
  /** The reason that the payload carries, for a release, a reassign, a takeover, a close or an undo (VT-5, WF-5). */
  readonly reason?: string
  /** The connector call, when the event records one (I13). */
  readonly call?: TimelineCall
  /** Whether a compensating event undid this event (S16, D6, #269); the event itself stays (I4). */
  readonly undone?: boolean
  /** The `seq` of the event that this compensating event undoes (S16, #269). */
  readonly undoes?: number
  /** The side effects of the undone event that already occurred, which the undo did not reverse (S16, A2). */
  readonly alreadySent?: readonly AlreadySentEffect[]
  /** On the change feed, the submission that the entry belongs to (VT-6). */
  readonly instance?: string
  /** On the change feed, the principal that the entry is about, when it is not the actor (VT-6). */
  readonly person?: ActorId
  /** On the change feed, the team that changed (AS-6). */
  readonly team?: string
  /** On the change feed, what a team change or a timer did (AS-6, SE-3). */
  readonly change?: string
}

/** What an entry of the change feed is about (VT-6). */
export const TIMELINE_KINDS = ['submissions', 'forms', 'people'] as const
export type TimelineKind = (typeof TIMELINE_KINDS)[number]

/** The kind of one event type (VT-6). What names no form and no person belongs to a submission. */
export function kindOf(type: string): TimelineKind {
  if (/^(identity|absence|config\.(grant|team|agent|absence))\./.test(type)) return 'people'
  return isConfigChange(type) ? 'forms' : 'submissions'
}

/** The filter of the change feed (VT-6): by flow slug and by event type. */
export type TimelineFilter = {
  /** The slug of the flow to keep (VT-6); absent keeps every flow. */
  readonly flow?: string
  /** The event type to keep (VT-6); absent keeps every type. */
  readonly type?: string
  /** The kind to keep (VT-6); absent keeps every kind. */
  readonly kind?: TimelineKind
  /** Keep the entries before this position of the log (I4). */
  readonly before?: number
  /** The most entries to answer. */
  readonly limit?: number
  /**
   * Who reads the feed. A submission that was never sent is a private draft, so
   * its entries show to its starter alone (VT-4). Absent keeps every entry.
   */
  readonly reader?: ActorId
  /** `desc` answers the newest entry first; the default is the log order (I4). */
  readonly order?: 'asc' | 'desc'
}

/**
 * The timeline (VT-5, S15): the entries of the log, in order. The timeline is
 * a projection of the log, never a second store (I4), so a rebuild reproduces
 * it and no two entries have an ambiguous order: `seq` is the one global order
 * of I4. Instance events and configuration changes share the feed. Pure and
 * deterministic (I6).
 */
export function timeline(log: Log): readonly TimelineEntry[] {
  const undone = undoneSeqs(log)
  return log.map((event) => entryOf(event, undone))
}

/**
 * The change feed, filtered (VT-6, S15). It keeps the entries that name the
 * flow and the entries of the event type, in log order; an absent filter keeps
 * every entry. An event of a submission belongs to the flow that the submission
 * runs, and names the submission. It is a projection of the log (I4), so it
 * reads no second store, and it is pure and deterministic (I6).
 */
export function timelineFor(log: Log, filter: TimelineFilter): readonly TimelineEntry[] {
  const undone = undoneSeqs(log)
  const flows = new Map<string, string>()
  const drafts = filter.reader === undefined ? new Set() : draftsOfOthers(log, filter.reader)
  const kept: Event[] = []
  for (const event of log) {
    const { instanceId, flow } = event.payload
    if (typeof instanceId === 'string' && typeof flow === 'string') flows.set(instanceId, flow)
    if (drafts.has(instanceId)) continue
    if (filter.type !== undefined && event.type !== filter.type) continue
    if (filter.kind !== undefined && kindOf(event.type) !== filter.kind) continue
    if (filter.before !== undefined && event.seq >= filter.before) continue
    if (filter.flow !== undefined && feedFlow(event, flows) !== filter.flow) continue
    kept.push(event)
  }
  if (filter.order === 'desc') kept.reverse()
  return kept.slice(0, filter.limit ?? kept.length).map((event) => {
    const flow = feedFlow(event, flows)
    return { ...entryOf(event, undone), ...(flow === undefined ? {} : { flow }), ...aboutOf(event) }
  })
}

/** The submissions that somebody else started and never sent (VT-4, ADR 0014). */
function draftsOfOthers(log: Log, reader: ActorId): ReadonlySet<unknown> {
  const drafts = new Set<unknown>()
  for (const event of log) {
    if (event.type === 'instance.started@1' && event.actor !== reader) {
      drafts.add(event.payload.instanceId)
    } else if (event.type === 'instance.submitted@1') drafts.delete(event.payload.instanceId)
  }
  return drafts
}

/** The flow of an event on the change feed: the one it names, else the one its submission runs. */
function feedFlow(event: Event, flows: ReadonlyMap<string, string>): string | undefined {
  const { instanceId } = event.payload
  return flowOf(event) ?? (typeof instanceId === 'string' ? flows.get(instanceId) : undefined)
}

const ABOUT_ABSENCE: ReadonlySet<string> = new Set([
  'config.absence.changed@1',
  'absence.started@1',
  'absence.ended@1',
])

/** Whom and what an entry of the change feed is about, beside its actor (VT-6). */
function aboutOf(event: Event): Pick<TimelineEntry, 'instance' | 'person' | 'team' | 'change'> {
  const { payload, type } = event
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value !== '' ? value : undefined
  const instance = text(payload.instanceId)
  const team = type.startsWith('config.team.') ? text(payload.team) : undefined
  const change =
    team !== undefined || type.startsWith('config.absence.')
      ? text(payload.change)
      : type.startsWith('timer.')
        ? text(payload.kind)
        : undefined
  // A send back names a step as `to`; the other moves name a person.
  const person =
    (team === undefined ? undefined : text(payload.member)) ??
    (type.startsWith('config.grant.') ? text(payload.principal) : undefined) ??
    (type.startsWith('config.agent.') ? text(payload.person) : undefined) ??
    (type.startsWith('identity.') ? text(payload.id) : undefined) ??
    (ABOUT_ABSENCE.has(type) ? text(payload.person) : undefined) ??
    (type.startsWith('task.reassigned') ? text(payload.to) : undefined) ??
    (type.startsWith('step.taken-over') ? text(payload.from) : undefined)
  return {
    ...(instance === undefined ? {} : { instance }),
    ...(person === undefined || person === event.actor ? {} : { person }),
    ...(team === undefined ? {} : { team }),
    ...(change === undefined ? {} : { change }),
  }
}

/** How long after its own time an event may arrive before the timeline says so (I14). */
const LATE_MS = 5 * 60_000

/** Project one event of the log into one entry of the timeline (VT-5, VT-6, I13). */
function entryOf(event: Event, undone: ReadonlySet<number>): TimelineEntry {
  const flow = flowOf(event)
  const step = stepOf(event)
  const comment = commentOf(event)
  const outcome = typeof event.payload.outcome === 'string' ? event.payload.outcome : undefined
  const result = typeof event.payload.result === 'string' ? event.payload.result : undefined
  const about = event.type === COMMENT_ADDED ? readAbout(event.payload.about) : undefined
  const reason = reasonOf(event)
  const standsFor = standsForOf(event)
  const call = event.type === CONNECTOR_CALLED ? callOf(event) : undefined
  const undoes =
    event.type === EVENT_UNDONE && typeof event.payload.eventId === 'number'
      ? event.payload.eventId
      : undefined
  const alreadySent = undoes === undefined ? [] : readAlreadySent(event)
  const prepared = event.payload.prepared
  return {
    seq: event.seq,
    at: event.at,
    ...(event.receivedAt !== undefined && event.receivedAt - event.at > LATE_MS
      ? { receivedAt: event.receivedAt }
      : {}),
    ...(event.actor === undefined ? {} : { actor: event.actor }),
    ...(standsFor === undefined ? {} : { standsFor }),
    ...(event.via === undefined ? {} : { via: event.via }),
    ...(isUse(prepared) ? { prepared } : {}),
    type: event.type,
    ...(flow === undefined ? {} : { flow }),
    ...(step === undefined ? {} : { step }),
    ...(typeof event.payload.part === 'string' ? { part: event.payload.part } : {}),
    // What an agent proposes is no outcome, whoever words the entry (AG-4).
    ...(event.type === CONNECTOR_CALLED || isPreparation(event.type) || outcome === undefined
      ? {}
      : { outcome }),
    ...(result === undefined ? {} : { result }),
    ...(comment === undefined ? {} : { comment }),
    ...(isRestricted(event) ? { audience: 'deciders' as const } : {}),
    ...(about === undefined ? {} : { about }),
    ...(reason === undefined ? {} : { reason }),
    ...(call === undefined ? {} : { call }),
    ...(undone.has(event.seq) ? { undone: true } : {}),
    ...(undoes === undefined ? {} : { undoes }),
    ...(alreadySent.length === 0 ? {} : { alreadySent }),
  }
}

/** Whether a payload says which prepared decision it answers; a dismissal names only an id. */
function isUse(value: unknown): value is PreparedUse {
  return typeof value === 'object' && value !== null && 'changed' in value
}

/**
 * The slug of the flow that an event names (VT-6, I4). A publication carries
 * its slug directly, a definition or title change carries its `flow`, a start
 * names the flow it runs, and a grant carries its resource, of the form
 * `flow:<slug>` or `flow:<slug>/step:<key>`. An event that names no flow has
 * none, so a flow filter does not keep it. The server uses it to filter the
 * log for one instance's configuration changes; it reads no other store and
 * no clock (I6).
 */
export function flowOf(event: Event): string | undefined {
  const payload = event.payload
  if (typeof payload.slug === 'string') return payload.slug
  if (typeof payload.flow === 'string') return payload.flow
  if (typeof payload.resource === 'string') return slugOfResource(payload.resource)
  return undefined
}

/**
 * The step key that one event's payload carries (VT-5, VT-6). A claim, a
 * completion, a skip and a close name `step`; a send back names the step it
 * addresses as `to`, which is the step the note and the reopened activity sit
 * on (WF-3). An event that names no step has none.
 */
function stepOf(event: Event): string | undefined {
  const step = event.payload.step
  if (typeof step === 'string') return step
  if (event.type !== STEP_SENT_BACK) return undefined
  const to = event.payload.to
  return typeof to === 'string' ? to : undefined
}

/** The comment that one event's payload carries, when it carries one (VT-5, VT-8, WF-3). */
function commentOf(event: Event): string | undefined {
  const comment =
    event.type === COMMENT_ADDED || event.type === COMMENT_CORRECTED
      ? event.payload.text
      : event.payload.comment
  return typeof comment === 'string' ? comment : undefined
}

/** The reason an event carries (WF-5, VT-5): why a task was released, reassigned, taken over, closed or undone. */
function reasonOf(event: Event): string | undefined {
  // A takeover keeps its reason under a name of its own (AS-3, S10).
  const reason = event.payload.reason ?? event.payload.why
  return typeof reason === 'string' && reason !== '' ? reason : undefined
}

/** The slug in a resource of the form `flow:<slug>...` (MVP.md 5.6, VT-6). */
function slugOfResource(resource: string): string | undefined {
  const match = /^flow:([^/]+)/.exec(resource)
  return match === null ? undefined : match[1]
}

/**
 * The connector call that one event records (I13). It reads the operation, the
 * time and the outcome, and only those three: the projection never carries a
 * response body, even when a malformed payload smuggles one.
 */
function callOf(event: Event): TimelineCall {
  const operation = event.payload.operation
  const time = event.payload.time
  const outcome = event.payload.outcome
  if (typeof operation !== 'string') {
    throw new Error(`timeline: ${CONNECTOR_CALLED} has no operation (I13)`)
  }
  if (typeof time !== 'number') {
    throw new Error(`timeline: ${CONNECTOR_CALLED} has no time (I13)`)
  }
  if (typeof outcome !== 'string') {
    throw new Error(`timeline: ${CONNECTOR_CALLED} has no outcome (I13)`)
  }
  return { operation, time, outcome }
}
