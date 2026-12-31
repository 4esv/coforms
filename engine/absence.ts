// Issue #318, S21, AS-8, AC-1, I4, I6, I8, I14, ADR 0038: a person is away for
// a period, and another person stands in for them.
//
// An absence is configuration: it changes who may act, so each change of it is
// one attributed operation on the log (I14), and the absences are a fold of
// those (I4), as the grants are. The period is two instants. The server reads
// the days of a person in the time zone of the installation. Who stands in for
// whom at a moment is a pure function of the log and that moment (I6), so a dry
// run with a moved clock and a page that stays open get the answer of the clock.

import { coversFlow } from './agents.js'
import { authorize, type Grant } from './authorize.js'
import { configOperation, configType } from './config.js'
import { publishedFlow } from './flow.js'
import { deprovisionedOf } from './membership.js'
import type { ActorId, Log, Operation, OperationDeps } from './operation.js'

export const ABSENCE_CHANGE_TYPE = configType('absence')

/** The event types of the two ends of a period, which the worker records (SE-5). */
export const ABSENCE_STARTED = 'absence.started@1'
export const ABSENCE_ENDED = 'absence.ended@1'

/** Every form, in the list of forms of an absence. */
export const ALL_FLOWS = '*'

/** How long an absence may last when the installation says nothing. */
export const DEFAULT_ABSENCE_DAYS = 90

const DAY_MS = 86_400_000
const MAX_NOTE = 500
const MAX_REASON = 500

export type Absence = {
  readonly id: string
  readonly person: ActorId
  readonly standIn: ActorId
  /** The first instant of the period, and the first one after it. */
  readonly from: number
  readonly until: number
  /** The slugs of the forms, or `*` alone. */
  readonly flows: readonly string[]
  /** What the person wants the stand-in to know. */
  readonly note?: string
  /** Who set it (I14). */
  readonly setBy: ActorId
  /** When somebody ended it before its last day; absent for one that ran out. */
  readonly endedAt?: number
  /** The position on the log of its newest change (I4). */
  readonly seq: number
}

/** What a person chooses. */
export type AbsenceDraft = {
  readonly standIn: ActorId
  readonly from: number
  readonly until: number
  readonly flows: readonly string[]
  readonly note?: string
}

const folded = new WeakMap<Log, { readonly length: number; readonly all: readonly Absence[] }>()

/** Every absence that the log records, by its start (I4). One that ended keeps its place. */
export function absencesOf(log: Log): readonly Absence[] {
  const held = folded.get(log)
  if (held?.length === log.length) return held.all
  const absences = new Map<string, Absence>()
  for (const { type, payload, actor, at, seq } of log) {
    if (type !== ABSENCE_CHANGE_TYPE || typeof payload.absence !== 'string') continue
    const id = payload.absence
    const before = absences.get(id)
    if (payload.change === 'ended') {
      if (before === undefined) continue
      // One that ends before it began never ran: its period is empty.
      const until = Math.max(before.from, Math.min(before.until, Number(payload.until)))
      absences.set(id, { ...before, until, endedAt: at, seq })
      continue
    }
    const { person, standIn, from, until, flows, note } = payload as unknown as Absence
    absences.set(id, {
      id,
      person,
      standIn,
      from,
      until,
      flows,
      ...(note === undefined ? {} : { note }),
      setBy: before?.setBy ?? actor ?? '',
      seq,
    })
  }
  const all = [...absences.values()].sort((a, b) => a.from - b.from || (a.id < b.id ? -1 : 1))
  folded.set(log, { length: log.length, all })
  return all
}

/** Whether a moment lies in the period. */
export function runs(absence: Absence, at: number): boolean {
  return absence.from <= at && at < absence.until
}

/**
 * The absences that have an effect at a moment (AS-8): the period runs, and the
 * directory still holds both people (ID-5). A stand-in who left leaves the
 * period as it is, with nobody in it.
 */
export function awayAt(log: Log, at: number): readonly Absence[] {
  const running = absencesOf(log).filter((absence) => runs(absence, at))
  if (running.length === 0) return running
  const gone = deprovisionedOf(log)
  return running.filter(({ person, standIn }) => !gone.has(person) && !gone.has(standIn))
}

/** The absence of one person for one form, among those that run (AS-8). There is at most one. */
export function absenceOf(
  away: readonly Absence[],
  person: ActorId,
  flow: string
): Absence | undefined {
  return away.find((absence) => absence.person === person && coversFlow(absence, flow))
}

/** What the engine needs to judge a change of an absence. */
export type AbsenceContext = {
  readonly log: Log
  readonly grants: readonly Grant[]
  readonly now: number
  /** When today began in the time zone of the installation. */
  readonly today: number
  /** The longest period, in days. */
  readonly longestDays: number
  /** Whether the directory holds a person who can sign in (ID-5). */
  readonly knows: (person: ActorId) => boolean
  /** Whether the actor has anything to do with a form; absent knows every form. */
  readonly knowsFlow?: (slug: string) => boolean
}

export type AbsenceResult =
  | { readonly accepted: true; readonly absence: Absence; readonly operation: Operation }
  | { readonly accepted: false; readonly status: 400 | 403 | 404 | 409; readonly reason: string }

const refused = (status: 400 | 403 | 404 | 409, reason: string): AbsenceResult => ({
  accepted: false,
  status,
  reason,
})

/** Whether somebody administers the absences of everybody. */
export function managesAbsences(grants: readonly Grant[]): boolean {
  return authorize(grants, 'org.grants', 'org')
}

/** Why an actor may not change the absence of a person, or undefined (I8). */
function notAllowed(
  person: ActorId,
  actor: ActorId,
  reason: string,
  grants: readonly Grant[]
): AbsenceResult | undefined {
  if (person === actor) return undefined
  if (!managesAbsences(grants)) {
    return refused(403, 'a stand-in for another person requires the scope org.grants on org')
  }
  if (reason === '') return refused(400, 'a change for another person needs a reason')
  return undefined
}

/** Name a stand-in for a period (AS-8, I14). The id of the absence comes from the caller (I1). */
export function setAbsence(
  id: string,
  person: ActorId,
  draft: AbsenceDraft,
  reason: string | undefined,
  actor: ActorId,
  context: AbsenceContext,
  deps: OperationDeps
): AbsenceResult {
  const why = reason?.trim() ?? ''
  const refusal = notAllowed(person, actor, why, context.grants)
  if (refusal !== undefined) return refusal
  if (absencesOf(context.log).some((absence) => absence.id === id)) {
    return refused(409, `the absence ${id} exists already`)
  }
  if (!context.knows(person)) return refused(404, `the directory has no active person ${person}`)
  if (draft.from < context.today) return refused(400, 'the first day is today or later')
  const begins = beginning(draft, context.now)
  const wrong = wrongDraft(id, person, begins, why, context)
  if (wrong !== undefined) return wrong
  return changed('set', id, person, begins, why, actor, deps)
}

/**
 * Change an absence that is not over (AS-8, I14). The first day of one that
 * runs stays: what was done on it was done under it.
 */
export function changeAbsence(
  id: string,
  change: Partial<Omit<AbsenceDraft, 'note'>> & { readonly note?: string | null },
  reason: string | undefined,
  actor: ActorId,
  context: AbsenceContext,
  deps: OperationDeps
): AbsenceResult {
  const held = absencesOf(context.log).find((absence) => absence.id === id)
  if (held === undefined || !mayKnow(held, actor, context.grants)) return missing(id)
  const why = reason?.trim() ?? ''
  const refusal = notAllowed(held.person, actor, why, context.grants)
  if (refusal !== undefined) return refusal
  if (held.until <= context.now) return refused(409, 'the absence is over')
  const { note, ...rest } = change
  const draft: AbsenceDraft = {
    standIn: held.standIn,
    from: held.from,
    until: held.until,
    flows: held.flows,
    ...rest,
    ...(note === undefined ? (held.note === undefined ? {} : { note: held.note }) : {}),
    ...(typeof note === 'string' ? { note } : {}),
  }
  if (draft.from !== held.from) {
    if (held.from <= context.now)
      return refused(409, 'the absence has begun, so its first day stays')
    if (draft.from < context.today) return refused(400, 'the first day is today or later')
  }
  const begins = draft.from === held.from ? draft : beginning(draft, context.now)
  const wrong = wrongDraft(id, held.person, begins, why, context)
  if (wrong !== undefined) return wrong
  return changed('changed', id, held.person, begins, why, actor, deps, held.setBy)
}

/** One that begins today begins now, so it never covers what was done this morning. */
const beginning = (draft: AbsenceDraft, now: number): AbsenceDraft => ({
  ...draft,
  from: draft.until > now ? Math.max(draft.from, Math.floor(now)) : draft.from,
})

/** End an absence now (AS-8, I14). What the stand-in decided stands. One that has not begun never runs. */
export function endAbsence(
  id: string,
  reason: string | undefined,
  actor: ActorId,
  context: Pick<AbsenceContext, 'log' | 'grants' | 'now'>,
  deps: OperationDeps
): AbsenceResult {
  const held = absencesOf(context.log).find((absence) => absence.id === id)
  if (held === undefined || !mayKnow(held, actor, context.grants)) return missing(id)
  const why = reason?.trim() ?? ''
  const refusal = notAllowed(held.person, actor, why, context.grants)
  if (refusal !== undefined) return refusal
  if (held.endedAt !== undefined || held.until <= context.now) {
    return refused(409, 'the absence is over')
  }
  const until = Math.max(held.from, Math.floor(context.now))
  const payload = {
    absence: id,
    change: 'ended',
    person: held.person,
    standIn: held.standIn,
    until,
    ...(why === '' ? {} : { reason: why }),
  }
  const operation = configOperation({ kind: 'absence', actor, payload }, deps)
  const absence = { ...held, until, endedAt: operation.at }
  return { accepted: true, absence, operation }
}

/** Whether somebody may know of an absence at all: the two people and the administrators (I8). */
export function mayKnow(absence: Absence, reader: ActorId, grants: readonly Grant[]): boolean {
  return absence.person === reader || absence.standIn === reader || managesAbsences(grants)
}

const missing = (id: string): AbsenceResult => refused(404, `there is no absence ${id}`)

/** Why the chosen period, people or forms do not stand (AS-8), or undefined. */
function wrongDraft(
  id: string,
  person: ActorId,
  draft: AbsenceDraft,
  reason: string,
  context: AbsenceContext
): AbsenceResult | undefined {
  const { standIn, from, until, flows, note } = draft
  if (standIn === person) return refused(400, 'a person cannot stand in for themselves')
  if (!context.knows(standIn)) {
    return refused(400, `the directory has no active person ${standIn} to stand in`)
  }
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(until) || until <= from) {
    return refused(400, 'the last day is the first day or later')
  }
  if (until <= context.now) return refused(400, 'the last day is today or later')
  // A clock change makes a day an hour shorter or longer.
  if (Math.round((until - from) / DAY_MS) > context.longestDays) {
    return refused(400, `an absence lasts at most ${context.longestDays} days`)
  }
  if (flows.length === 0) return refused(400, 'an absence names every form or some of them')
  if (flows.includes(ALL_FLOWS) && flows.length > 1) {
    return refused(400, 'an absence names every form or some of them, not both')
  }
  // A form that the actor has nothing to do with answers as one that does not exist (I8).
  const held = absencesOf(context.log).find((absence) => absence.id === id)?.flows ?? []
  const unknown = flows.find(
    (flow) =>
      flow !== ALL_FLOWS &&
      !held.includes(flow) &&
      (publishedFlow(context.log, flow) === undefined || context.knowsFlow?.(flow) === false)
  )
  if (unknown !== undefined) return refused(400, `you have no published form ${unknown}`)
  if ((note?.length ?? 0) > MAX_NOTE)
    return refused(400, `a note has at most ${MAX_NOTE} characters`)
  if (reason.length > MAX_REASON) {
    return refused(400, `a reason has at most ${MAX_REASON} characters`)
  }
  // Two stand-ins of one person for one form would both have the one decision (A9).
  const other = absencesOf(context.log).find(
    (absence) =>
      absence.id !== id &&
      absence.person === person &&
      absence.from < until &&
      from < absence.until &&
      (flows.includes(ALL_FLOWS) ||
        flows.some((flow) => coversFlow(absence, flow)) ||
        absence.flows.includes(ALL_FLOWS))
  )
  if (other !== undefined) {
    return refused(409, 'another absence of this person has some of these days for the same form')
  }
  return undefined
}

function changed(
  change: 'set' | 'changed',
  id: string,
  person: ActorId,
  draft: AbsenceDraft,
  reason: string,
  actor: ActorId,
  deps: OperationDeps,
  setBy: ActorId = actor
): AbsenceResult {
  const { standIn, from, until } = draft
  const flows = [...new Set(draft.flows)].sort()
  const said = draft.note?.trim() ?? ''
  const note = said === '' ? {} : { note: said }
  const operation = configOperation(
    {
      kind: 'absence',
      actor,
      payload: {
        absence: id,
        change,
        person,
        standIn,
        from,
        until,
        flows,
        ...note,
        ...(reason === '' ? {} : { reason }),
      },
    },
    deps
  )
  return {
    accepted: true,
    absence: { id, person, standIn, from, until, flows, ...note, setBy, seq: 0 },
    operation,
  }
}
