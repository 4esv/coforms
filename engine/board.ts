// Issue #292, VT-7, VT-2, VT-4, I4, I6, I8: where every submission stands.
//
// The board is a read over many instances. The caller loads them from the
// projections, and this module decides who sees which one, what a row says and
// what the numbers of a flow are. Each row passes `mayRead` before anything is
// counted (I8), so no count tells of a submission the reader may not open, and
// a draft exists for its starter alone (VT-4). The step states and the due
// time come from the tracker (VT-2), so a row and the submission's own page
// agree. Every function is pure (I6): the caller passes the time.

import type { Grant } from './authorize.js'
import type { FlowDefinition, JsonValue } from './definition.js'
import type { Assignee, Instance } from './instance.js'
import { refreshLive } from './instances.js'
import type { ActorId, Log } from './operation.js'
import { isLiveTarget } from './resolve.js'
import type { TargetResolver } from './routing.js'
import { actsFor } from './standing.js'
import { mayRead, type StatusState, status } from './status.js'
import { staysOf } from './stays.js'
import { type TrackerPart, type TrackerState, trackerOf } from './tracker.js'
import { REJECTED } from './transitions.js'

/** One instance as the board loads it: the projection, without its form values (VT-4). */
export type BoardInstance = Instance & {
  readonly instanceId: string
  /** Its number (ADR 0026); a store without one gives the short form of the id. */
  readonly number?: string
  readonly flow: string
  /** When the starter first submitted it; absent for a draft. */
  readonly submittedAt?: number
  /** When it finished, or was withdrawn or cancelled. */
  readonly endedAt?: number
  /** When it last changed. A comment does not count, because not everyone may know of it (VT-8, I8). */
  readonly updatedAt?: number
  /** The people that its open group step still waits for (AS-7); absent on a step for one person. */
  readonly pending?: readonly ActorId[]
  /** Everybody who decides on that step, and who has decided on it (AS-7, AS-8). */
  readonly deciders?: readonly ActorId[]
  readonly decided?: readonly ActorId[]
}

/** The kinds of submission that the list filters by (VT-7). */
export const BOARD_FILTERS = [
  'waiting',
  'unclaimed',
  'overdue',
  'unroutable',
  'done',
  'rejected',
  'withdrawn',
  'cancelled',
  'draft',
] as const
export type BoardFilter = (typeof BOARD_FILTERS)[number]

/** The orders of the list (VT-7). */
export const BOARD_SORTS = ['age', 'submitted', 'due'] as const
export type BoardSort = (typeof BOARD_SORTS)[number]

/** Which way an order runs. */
export type SortOrder = 'asc' | 'desc'

/** The way that each of these orders runs when nobody says: the longest wait, the newest, the nearest. */
const NATURAL: Readonly<Record<BoardSort, SortOrder>> = {
  age: 'desc',
  submitted: 'desc',
  due: 'asc',
}

/** What a row shows in a column that the list sorts by; undefined for an empty cell. */
export type SortCell = (row: BoardRow) => string | number | undefined

/** Where one submission stands (VT-7). It holds ids, not names, and no form value. */
export type BoardRow = {
  readonly id: string
  readonly number: string
  readonly flow: string
  readonly definitionVersion: string
  readonly starter?: ActorId
  readonly state: StatusState
  /** The result of the outcome that ended it (ADR 0018). */
  readonly result?: string
  readonly currentStep?: string
  readonly stepIndex: number
  readonly stepCount: number
  readonly steps: readonly {
    readonly key: string
    readonly label?: string
    readonly state: TrackerState
    /** The answers of now leave this coming step out (`TrackerStep`). */
    readonly notNeeded?: true
  }[]
  readonly holder?: ActorId
  /** Who may act on the open step; empty when no step is open. */
  readonly assignees: readonly ActorId[]
  /** The person that the reader may act for on it, while they are away (AS-8). */
  readonly standsFor?: ActorId
  readonly unroutable: boolean
  readonly submittedAt?: number
  readonly stepSince?: number
  readonly dueAt?: number
  readonly overdue: boolean
  readonly doneAt?: number
  /** When anything last happened to it. */
  readonly updatedAt?: number
  readonly revisions: number
  /** The parts of the open step (WF-6), in its order; absent on a step without parts. */
  readonly parts?: readonly RowPart[]
}

/** One part of the open step as a list shows it (WF-6): enough to say who the request waits for. */
export type RowPart = {
  readonly key: string
  readonly label?: string
  readonly state: TrackerPart['state']
  /** Who may still decide on it. */
  readonly pending: readonly ActorId[]
  readonly unroutable: boolean
  readonly dueAt?: number
  readonly overdue: boolean
}

/** One finished stay at a step: the instance entered it and left it. */
export type StepPass = { readonly step: string; readonly from: number; readonly to: number }

/** One step of a flow's board (VT-7). */
export type BoardStep = {
  readonly key: string
  readonly index: number
  readonly form: boolean
  readonly retired: boolean
  readonly waiting: number
  readonly overdue: number
  readonly oldestSince?: number
  readonly medianMs?: number
  readonly passes: number
}

/** The numbers of one flow (VT-7). */
export type FlowBoard = {
  readonly steps: readonly BoardStep[]
  readonly totals: {
    readonly waiting: number
    readonly overdue: number
    readonly doneThisWeek: number
    readonly done: number
    /** The ones that an outcome rejected (ADR 0018); `done` does not count them. */
    readonly rejected: number
    readonly medianMs?: number
  }
  readonly bottleneck?: { readonly step: string; readonly reason: 'overdue' | 'slowest' }
}

const WEEK_MS = 7 * 24 * 3_600_000

/** `mayRead` reads the flow and the grants only; a row is authorized before its definition loads. */
const NO_DEFINITION: FlowDefinition = { schemaVersion: 2, steps: [] }

/**
 * The instances that one actor may read (I8, AC-5, AS-2, VT-4): the rule of
 * `mayRead`, with the group and the team targets read again through the
 * resolver (AS-4), as the instance read does. The people of a step that several
 * people decide are the ones at its entry (ADR 0017), which only the definition
 * tells, so without `definitionOf` such a step reads its group again.
 */
export function readableInstances<T extends BoardInstance>(
  actor: ActorId,
  instances: readonly T[],
  context: {
    readonly grants: readonly Grant[]
    readonly resolve?: TargetResolver
    readonly definitionOf?: (instance: T) => FlowDefinition | undefined
  }
): readonly T[] {
  const { grants, resolve, definitionOf } = context
  return instances.filter((instance) => {
    const definition = definitionOf?.(instance) ?? NO_DEFINITION
    return mayRead(
      actor,
      resolve === undefined ? instance : refreshLive(instance, resolve, definition),
      { flow: instance.flow, definition, log: [], grants }
    )
  })
}

/** Whether a step of the instance is open: it is submitted, and neither finished nor closed. */
export function isOpen(instance: BoardInstance): boolean {
  return (
    instance.submitted !== false &&
    instance.done !== true &&
    instance.withdrawal === undefined &&
    instance.currentStep !== undefined
  )
}

/**
 * The row of one instance (VT-7). `log` holds the instance's own events, and
 * `resolve` answers a team's current members, so the row names who can act now
 * (AS-4). The caller authorized the instance with `readableInstances`.
 */
export function boardRow(
  instance: BoardInstance,
  context: {
    readonly definition: FlowDefinition
    readonly log: Log
    readonly now: number
    readonly resolve?: TargetResolver
    /** Who reads the row, for whom they stand in (`withStanding`). */
    readonly reader?: ActorId
    /** The answers that the reader may see, for the steps that are not needed (`trackerOf`). */
    readonly known?: Readonly<Record<string, JsonValue>>
  }
): BoardRow {
  const { definition, log, now } = context
  const tracker = trackerOf(instance, definition, log, context.known)
  const line = status(instance, definition, log, tracker)
  const open = isOpen(instance)
  const step = instance.currentStep ?? instance.previousStep
  const current = tracker.find((entry) => entry.key === step)
  const dueAt = open ? current?.dueAt : undefined
  const standing =
    open && context.reader !== undefined ? actsFor(instance, context.reader) : undefined
  return {
    id: instance.instanceId,
    number: instance.number ?? submissionNumber(instance.instanceId),
    flow: instance.flow,
    definitionVersion: instance.definitionVersion,
    ...(instance.starter === undefined ? {} : { starter: instance.starter }),
    state: line.state,
    ...(line.result === undefined ? {} : { result: line.result }),
    ...(step === undefined ? {} : { currentStep: step }),
    stepIndex: line.step,
    stepCount: line.totalSteps,
    steps: tracker.map((entry) => ({
      key: entry.key,
      ...(entry.label === undefined ? {} : { label: entry.label }),
      state: entry.state,
      ...(entry.notNeeded === undefined ? {} : { notNeeded: entry.notNeeded }),
    })),
    ...(open && instance.holder !== undefined ? { holder: instance.holder } : {}),
    assignees: open ? actingOn(instance, context.resolve) : [],
    ...(standing === undefined ? {} : { standsFor: standing.person }),
    unroutable: open && instance.queue !== undefined,
    ...(instance.submittedAt === undefined ? {} : { submittedAt: instance.submittedAt }),
    ...(open && current?.startAt !== undefined ? { stepSince: current.startAt } : {}),
    ...(dueAt === undefined ? {} : { dueAt }),
    overdue: dueAt !== undefined && dueAt < now,
    ...(instance.endedAt === undefined ? {} : { doneAt: instance.endedAt }),
    ...(instance.updatedAt === undefined ? {} : { updatedAt: instance.updatedAt }),
    revisions: Object.values(instance.revisions ?? {}).reduce(
      (sum, revision) => sum + Math.max(0, revision - 1),
      0
    ),
    ...(open && current?.parts !== undefined
      ? { parts: current.parts.map((part) => rowPart(part, now)) }
      : {}),
  }
}

function rowPart(part: TrackerPart, now: number): RowPart {
  const { key, label, state, pending = [], unroutable = false, dueAt } = part
  return {
    key,
    ...(label === undefined ? {} : { label }),
    state,
    pending,
    unroutable,
    ...(dueAt === undefined ? {} : { dueAt }),
    overdue: state === 'waiting' && dueAt !== undefined && dueAt < now,
  }
}

/** Whether a row is of one kind (VT-7). Without a kind, every row but a draft is. */
export function matchesFilter(row: BoardRow, filter: BoardFilter | undefined): boolean {
  const open = row.state === 'waiting' || row.state === 'in-progress'
  switch (filter) {
    case undefined:
      return row.state !== 'draft'
    case 'waiting':
      return open
    case 'unclaimed':
      return open && row.holder === undefined
    case 'overdue':
      return row.overdue
    case 'unroutable':
      return row.unroutable
    case 'done':
      return row.state === 'done' && row.result !== REJECTED
    case 'rejected':
      return row.result === REJECTED
    default:
      return row.state === filter
  }
}

/** Whether a row is of one of some kinds; without any, every row but a draft is. */
export function matchesFilters(row: BoardRow, filters: readonly BoardFilter[] = []): boolean {
  return filters.length === 0
    ? matchesFilter(row, undefined)
    : filters.some((filter) => matchesFilter(row, filter))
}

/** Whether a request came back to the person who made it, who alone can go on (ADR 0014, WF-3). */
export function isReturned(row: BoardRow): boolean {
  return row.state === 'draft' && row.revisions > 0
}

/**
 * Whether a row waits for one person: they hold its open step, they may take it
 * (AS-2), or it is theirs and came back. When they read the rows themselves, the
 * tasks of the people they stand in for count too (AS-8). The inbox counts the
 * same rows.
 */
export function isAssigned(row: BoardRow, person: ActorId | undefined, reader?: ActorId): boolean {
  if (person !== undefined && isReturned(row)) return row.starter === person
  if (!matchesFilter(row, 'waiting')) return false
  if (person === undefined) return row.holder === undefined
  if (person === reader && row.standsFor !== undefined) return true
  return row.holder === undefined ? row.assignees.includes(person) : row.holder === person
}

/** How many rows are of each kind; `all` counts every row but the drafts. */
export function countRows(
  rows: readonly BoardRow[]
): Readonly<Record<BoardFilter | 'all', number>> {
  const counts: Record<string, number> = {
    all: rows.filter((row) => matchesFilter(row, undefined)).length,
  }
  for (const filter of BOARD_FILTERS) {
    counts[filter] = rows.filter((row) => matchesFilter(row, filter)).length
  }
  return counts as Record<BoardFilter | 'all', number>
}

/** Whether a row holds the search text: in its starter's name, its number or its id. */
export function matchesText(row: BoardRow, text: string, starterName: string): boolean {
  const wanted = text.trim().toLowerCase()
  if (wanted === '') return true
  if (starterName.toLowerCase().includes(wanted)) return true
  if (row.id.toLowerCase().startsWith(wanted)) return true
  // "No. 2C86EB" is the start of an id, as an email from before the numbers has it (ADR 0026).
  const number = wanted.replace(/^no\.\s*/, '')
  if (number === '') return false
  return row.number.toLowerCase().includes(number) || row.id.toLowerCase().startsWith(number)
}

/** Rows in one order, with the id as the last word, so two reads agree (I6). */
export function sortRows(rows: readonly BoardRow[], sort: BoardSort): readonly BoardRow[] {
  return [...rows].sort((a, b) => compareRows(a, b, sort))
}

/**
 * One page of the sorted rows. The cursor holds the sort keys of the last row
 * of the page before, not its position, so a submission that moved between two
 * reads neither repeats nor hides another.
 */
export function pageRows(
  rows: readonly BoardRow[],
  options: {
    readonly sort: BoardSort | SortCell
    readonly order?: SortOrder
    readonly limit: number
    readonly after?: BoardCursor
  }
): { readonly items: readonly BoardRow[]; readonly next?: BoardCursor } {
  const { sort, after } = options
  const natural = typeof sort === 'function' ? 'asc' : NATURAL[sort]
  const back = options.order !== undefined && options.order !== natural
  const key = (row: BoardRow): BoardCursor => {
    if (typeof sort !== 'function') return cursorOf(row, sort)
    const cell = sort(row)
    // An empty cell comes last, whichever way the order runs.
    return cell === undefined || cell === '' ? [1, 0, row.id] : [0, cell, row.id]
  }
  const sorted = rows
    .map((row) => ({ row, key: key(row) }))
    .sort((a, b) => compareCursors(a.key, b.key, back))
  const rest =
    after === undefined
      ? sorted
      : sorted.filter((entry) => compareCursors(entry.key, after, back) > 0)
  const items = rest.slice(0, options.limit)
  const last = items[items.length - 1]
  return rest.length > items.length && last !== undefined
    ? { items: items.map(({ row }) => row), next: last.key }
    : { items: items.map(({ row }) => row) }
}

/** The sort keys of one row: the group, the cell or the time inside it, and the id. */
export type BoardCursor = readonly [number, number | string, string]

/** Read a cursor that a client sent back, or undefined when it is not one. */
export function readCursor(value: unknown): BoardCursor | undefined {
  if (!Array.isArray(value) || value.length !== 3) return undefined
  const [group, key, id] = value
  return typeof group === 'number' &&
    (typeof key === 'number' || typeof key === 'string') &&
    typeof id === 'string'
    ? [group, key, id]
    : undefined
}

/**
 * The finished stays of one instance at its steps, from its own events (VT-7,
 * I4). A stay ends when the step completes or sends the instance back. The
 * time in the request form is the starter's draft, so it is not one (VT-4).
 */
export function passesOf(definition: FlowDefinition, log: Log): readonly StepPass[] {
  const form = definition.steps[0]?.key
  return staysOf(definition, log).flatMap(({ step, from, to, end }) =>
    to === undefined || end === 'closed' || step === form ? [] : [{ step, from, to }]
  )
}

/**
 * The numbers of one flow (VT-7), over the rows and the passes that the actor
 * may read (I8). `definition` is the newest published version.
 */
export function flowBoard(
  definition: FlowDefinition,
  rows: readonly BoardRow[],
  passes: readonly StepPass[],
  now: number
): FlowBoard {
  const open = rows.filter((row) => matchesFilter(row, 'waiting'))
  const keys = definition.steps.map((step) => step.key)
  const retired = [...new Set(open.map((row) => row.currentStep ?? ''))]
    .filter((key) => key !== '' && !keys.includes(key))
    .sort()
  const steps = [...keys, ...retired].map((key, position): BoardStep => {
    const here = open.filter((row) => row.currentStep === key)
    const since = here.flatMap((row) => (row.stepSince === undefined ? [] : [row.stepSince]))
    const spent = passes.filter((pass) => pass.step === key).map((pass) => pass.to - pass.from)
    const medianMs = median(spent)
    return {
      key,
      index: position + 1,
      form: position === 0,
      retired: position >= keys.length,
      waiting: here.length,
      overdue: here.filter((row) => row.overdue).length,
      ...(since.length === 0 ? {} : { oldestSince: Math.min(...since) }),
      ...(medianMs === undefined ? {} : { medianMs }),
      passes: spent.length,
    }
  })
  const done = rows.filter((row) => matchesFilter(row, 'done'))
  const endToEnd = median(
    done.flatMap((row) =>
      row.doneAt === undefined || row.submittedAt === undefined
        ? []
        : [row.doneAt - row.submittedAt]
    )
  )
  const bottleneck = bottleneckOf(steps)
  return {
    steps,
    totals: {
      waiting: open.length,
      overdue: open.filter((row) => row.overdue).length,
      doneThisWeek: done.filter((row) => row.doneAt !== undefined && row.doneAt > now - WEEK_MS)
        .length,
      done: done.length,
      rejected: rows.filter((row) => matchesFilter(row, 'rejected')).length,
      ...(endToEnd === undefined ? {} : { medianMs: endToEnd }),
    },
    ...(bottleneck === undefined ? {} : { bottleneck }),
  }
}

/**
 * The step that holds the flow up (VT-7): the one with the most overdue, else
 * the slowest by median when at least two steps have one to compare. The
 * earlier step wins a tie.
 */
export function bottleneckOf(steps: readonly BoardStep[]): FlowBoard['bottleneck'] {
  let late: BoardStep | undefined
  let slow: BoardStep | undefined
  for (const step of steps) {
    if (step.overdue > (late?.overdue ?? 0)) late = step
    if (step.medianMs !== undefined && step.medianMs > (slow?.medianMs ?? 0)) slow = step
  }
  if (late !== undefined) return { step: late.key, reason: 'overdue' }
  const measured = steps.filter((step) => step.medianMs !== undefined)
  if (slow === undefined || measured.length < 2) return undefined
  return { step: slow.key, reason: 'slowest' }
}

/**
 * The short form of an id, for a store that gives no number (ADR 0026). An id that ends in a
 * number gives that number; any other gives its first six characters, so the
 * number leads back to the id and claims no sequence. It is the rule of
 * `serialOf` in the interface kit. The id stays the key.
 */
export function submissionNumber(id: string): string {
  const digits = /(?:^|[^0-9a-z])(\d{1,6})$/i.exec(id)?.[1]
  if (digits !== undefined && !/^[0-9a-f]{8}-/i.test(id)) return digits.padStart(4, '0')
  return id
    .replace(/[^0-9a-z]/gi, '')
    .slice(0, 6)
    .toUpperCase()
}

/** The middle of the values, or the mean of the two in the middle, in whole milliseconds. */
export function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const upper = sorted[middle] ?? 0
  return sorted.length % 2 === 1 ? upper : Math.round(((sorted[middle - 1] ?? upper) + upper) / 2)
}

/** The people who may act on the open step, each once. */
function actingOn(
  instance: BoardInstance,
  resolve: TargetResolver | undefined
): readonly ActorId[] {
  // Who has decided a group step waits for nobody, so the step is not theirs any more (AS-7).
  if (instance.pending !== undefined) return instance.pending
  return membersNow(
    instance.assignees.filter((assignee) => assignee.step === instance.currentStep),
    resolve
  )
}

/** The members that some assignees name now (AS-4). */
function membersNow(
  assignees: readonly Assignee[],
  resolve: TargetResolver | undefined
): readonly ActorId[] {
  const members = new Set<ActorId>()
  for (const assignee of assignees) {
    const live = resolve !== undefined && isLiveTarget(assignee.target)
    const now = live ? resolve(assignee.target) : []
    // A directory that does not answer leaves the members the task recorded.
    for (const member of now.length > 0 ? now : assignee.members) members.add(member)
  }
  return [...members]
}

/** One open task, as the count of a person's work reads it (AS-2, AS-7). */
export type OpenTask = {
  readonly holder?: ActorId
  readonly assignees: readonly Assignee[]
  /** The people that a group step still waits for (AS-7). */
  readonly pending?: readonly ActorId[]
}

/** What each person has open (AS-2): the tasks they hold, and those they may take or must decide. */
export function openWork(
  tasks: readonly OpenTask[],
  resolve: TargetResolver
): ReadonlyMap<ActorId, { readonly holding: number; readonly waiting: number }> {
  const work = new Map<ActorId, { holding: number; waiting: number }>()
  const of = (id: ActorId) => {
    const found = work.get(id) ?? { holding: 0, waiting: 0 }
    work.set(id, found)
    return found
  }
  for (const task of tasks) {
    if (task.holder !== undefined) of(task.holder).holding += 1
    else {
      for (const id of new Set(task.pending ?? membersNow(task.assignees, resolve))) {
        of(id).waiting += 1
      }
    }
  }
  return work
}

/** The sort keys of a row; a smaller one comes first. */
function cursorOf(row: BoardRow, sort: BoardSort): BoardCursor {
  if (sort === 'submitted') return [0, -(row.submittedAt ?? 0), row.id]
  if (sort === 'due' && row.dueAt !== undefined) return [0, row.dueAt, row.id]
  if (matchesFilter(row, 'waiting')) return [1, row.stepSince ?? 0, row.id]
  return [2, -(row.doneAt ?? 0), row.id]
}

function compareRows(a: BoardRow, b: BoardRow, sort: BoardSort): number {
  return compareCursors(cursorOf(a, sort), cursorOf(b, sort))
}

/** `back` turns the cells around and leaves the groups and the ids, so an empty cell stays last. */
function compareCursors(a: BoardCursor, b: BoardCursor, back = false): number {
  if (a[0] !== b[0]) return a[0] - b[0]
  const cells = compareCells(a[1], b[1])
  if (cells !== 0) return back ? -cells : cells
  return a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0
}

/** Text as people sort it, in one fixed language, so that every server agrees (I6). */
const WORDS = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

function compareCells(a: number | string, b: number | string): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return WORDS.compare(String(a), String(b))
}
