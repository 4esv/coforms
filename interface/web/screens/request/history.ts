// The versions of a request, from its own events: what each event changed in
// the answers, and what came back different after somebody returned it (WF-3,
// VT-5, I4). Pure: the caller reads the log and names people and fields.

import type { JsonValue } from '../../../app/form.js'
import type { Event } from '../../../client/client.js'

/** One answer before and after an event. */
export interface Change {
  readonly key: string
  readonly before: JsonValue | undefined
  readonly after: JsonValue | undefined
}

export interface AuditEntry {
  readonly event: Event
  /** The answers that this event changed. */
  readonly changes: readonly Change[]
  /** A later event took this one back. */
  readonly undone: boolean
}

/** A step that was answered again after the request was returned to it. */
export interface Revision {
  readonly step: string
  /** 2 for the first answer after a return. */
  readonly version: number
  readonly at: number
  readonly by: string | undefined
  readonly returned: {
    readonly by: string | undefined
    readonly at: number
    readonly comment: string | undefined
    readonly from: string | undefined
  }
  readonly changes: readonly Change[]
}

type Values = Readonly<Record<string, JsonValue>>

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

const valuesOf = (event: Event): Values => {
  const { values } = event.payload
  return typeof values === 'object' && values !== null && !Array.isArray(values)
    ? (values as Values)
    : {}
}

/** Two stored values are the same answer, whatever the order of the keys. */
export function same(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
  if (a === b) return true
  const blank = (value: JsonValue | undefined): boolean =>
    value === undefined || value === null || value === ''
  if (blank(a) && blank(b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (a === undefined || b === undefined) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((entry, index) => same(entry, b[index]))
  }
  const [left, right] = [a as Values, b as Values]
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) =>
    same(left[key], right[key])
  )
}

const changed = (before: Values, after: Values): readonly Change[] =>
  Object.keys(after)
    .filter((key) => !same(before[key], after[key]))
    .map((key) => ({ key, before: before[key], after: after[key] }))

const undoneSeqs = (events: readonly Event[]): ReadonlySet<unknown> =>
  new Set(
    events.filter((event) => event.type === 'event.undone@1').map((event) => event.payload.eventId)
  )

/** Every event with the answers it changed, in the order of the log. */
export function auditOf(events: readonly Event[]): readonly AuditEntry[] {
  const undone = undoneSeqs(events)
  let held: Values = {}
  return events.map((event) => {
    // What an agent proposed is no answer until a person decides (AG-4).
    const values = event.type === 'task.prepared@1' ? {} : valuesOf(event)
    const changes = changed(held, values)
    const taken = undone.has(event.seq)
    if (!taken) held = { ...held, ...values }
    return { event, changes, undone: taken }
  })
}

const ANSWERED = new Set(['instance.submitted@1', 'step.completed@1'])

/** The answers that came after a return, oldest first, against the ones before it. */
export function revisionsOf(events: readonly Event[]): readonly Revision[] {
  const undone = undoneSeqs(events)
  const last = new Map<string, Values>()
  const versions = new Map<string, number>()
  const returns = new Map<string, Revision['returned']>()
  const found: Revision[] = []
  for (const event of events) {
    if (undone.has(event.seq)) continue
    if (event.type === 'step.sent-back@1') {
      const to = text(event.payload.to)
      if (to !== undefined) {
        returns.set(to, {
          by: event.actor,
          at: event.at,
          comment: text(event.payload.comment),
          from: text(event.payload.from),
        })
      }
      continue
    }
    if (!ANSWERED.has(event.type)) continue
    const step = text(event.payload.step)
    if (step === undefined) continue
    const before = last.get(step)
    const after = { ...before, ...valuesOf(event) }
    const version = (versions.get(step) ?? 0) + 1
    versions.set(step, version)
    last.set(step, after)
    const returned = returns.get(step)
    if (before === undefined || returned === undefined) continue
    returns.delete(step)
    found.push({
      step,
      version,
      at: event.at,
      by: event.actor,
      returned,
      changes: changed(before, after),
    })
  }
  return found
}

/** What each answer was before the newest return of its step, by key. */
export function earlierOf(revisions: readonly Revision[]): ReadonlyMap<string, Change> {
  const newest = new Map(revisions.map((revision) => [revision.step, revision] as const))
  return new Map(
    [...newest.values()].flatMap((revision) =>
      revision.changes.map((change) => [change.key, change] as const)
    )
  )
}

/** The rows of a table that differ, by their place: what was added, removed or changed. */
export function rowsChanged(
  before: JsonValue | undefined,
  after: JsonValue | undefined
): readonly { readonly row: number; readonly before?: JsonValue; readonly after?: JsonValue }[] {
  const rows = (value: JsonValue | undefined): readonly JsonValue[] =>
    Array.isArray(value) ? value : []
  const [was, is] = [rows(before), rows(after)]
  return Array.from({ length: Math.max(was.length, is.length) }, (_, index) => ({
    row: index + 1,
    ...(was[index] === undefined ? {} : { before: was[index] as JsonValue }),
    ...(is[index] === undefined ? {} : { after: is[index] as JsonValue }),
  })).filter((entry) => !same(entry.before, entry.after))
}
