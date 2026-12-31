// Issue #292, VT-7, VT-4, I8, I12: the two board reads of the API. This module
// loads the projections, asks the engine which rows the principal may read and
// what they say (engine/board.ts), and adds the names people know. It decides
// no authorization and no number of its own (A9).
//
// The list reads the events of the open submissions, because the age and the
// due time come from them, and of the rows of one page. A finished submission
// that no page shows costs one projection row.

import type { Pool } from 'pg'
import { type Absence, absenceOf, awayAt } from '../engine/absence.js'
import { coversFlow } from '../engine/agents.js'
import {
  BOARD_FILTERS,
  BOARD_SORTS,
  type BoardCursor,
  type BoardFilter,
  type BoardInstance,
  type BoardRow,
  type BoardSort,
  boardRow,
  countRows,
  flowBoard,
  isAssigned,
  isOpen,
  isReturned,
  matchesFilter,
  matchesFilters,
  matchesText,
  openWork,
  pageRows,
  passesOf,
  readableInstances,
  readCursor,
  type SortCell,
  type SortOrder,
} from '../engine/board.js'
import { type ControlType, fieldsOf, type JsonValue } from '../engine/definition.js'
import { valueCell } from '../engine/export.js'
import { GRANT_CHANGE_TYPE } from '../engine/grants.js'
import { amountOf } from '../engine/request.js'
import type { TargetResolver } from '../engine/routing.js'
import { foldedHolds, holdsTerms, searchTerms } from '../engine/search.js'
import { withStanding } from '../engine/standing.js'
import { TEAM_CHANGE_TYPE } from '../engine/teams.js'
import { type CountedInstance, commentCounts } from './comments.js'
import { dayName, dayOf, isZone, readDay, startOfDay } from './days.js'
import {
  ABSENCE_TYPES,
  type BoardVersion,
  boardVersionKey,
  type Principal,
  readBoardInstances,
  readBoardVersions,
  readDisplayNames,
  readEventsOfTypes,
  readHead,
  readInstanceEvents,
  readNewestVersion,
  readOpenTasks,
} from './db.js'
import { asReadBy, type Reader, readerOf, teamResolver } from './reader.js'
import { type RequestIndex, readRequests } from './requests.js'
import { rightsNow } from './standing.js'

/** Who reads the board, when, and how the directory answers a name that the cache lacks. */
export type BoardReader = {
  readonly principal: Principal
  readonly now: number
  /** The time zone of the installation, in which an absence has its days. */
  readonly timeZone: string
  readonly lookup: (id: string) => Promise<{ readonly displayName: string } | undefined>
}

/** A range of time, with both ends inside it. */
type Range = { readonly from?: number; readonly to?: number }

/** The filters of the list. */
export type BoardFilters = {
  readonly flow?: string
  readonly step?: string
  /** Any of these kinds. */
  readonly states?: readonly BoardFilter[]
  readonly holder?: string
  readonly starter?: string
  /** Who the open step waits for: a person, `me`, or `unassigned`. */
  readonly assignee?: string
  readonly due?: Range
  readonly updated?: Range
  readonly submitted?: Range
  /** Only the ones that a step sent back at least once. */
  readonly returned?: boolean
  readonly q?: string
}

/** The columns that the list sorts by beside the orders of the engine. */
const COLUMN_SORTS = [
  'number',
  'subject',
  'form',
  'requester',
  'state',
  'step',
  'assignee',
  'updated',
] as const
type ColumnSort = (typeof COLUMN_SORTS)[number]

/** The query of the list, as `readBoardQuery` accepted it. */
export type BoardQuery = BoardFilters & {
  readonly sort: BoardSort | ColumnSort | { readonly field: string }
  readonly order?: SortOrder
  /** The form fields that each row shows; they need `flow`. */
  readonly fields: readonly string[]
  readonly limit: number
  readonly after?: BoardCursor
  /** The time zone of the reader: then the rows of one day stand by their number. */
  readonly zone?: string
}

/** The people one row names, at most this many. */
const SHOWN_ASSIGNEES = 8
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200
const MAX_FIELDS = 20

/** The parameters of the list that a saved view can hold (VT-12). */
export const VIEW_FILTERS: readonly string[] = [
  'flow',
  'step',
  'state',
  'assignee',
  'holder',
  'starter',
  'q',
  'dueFrom',
  'dueTo',
  'updatedFrom',
  'updatedTo',
  'submittedFrom',
  'submittedTo',
  'returned',
  'fields',
]

/** Read the query of `GET /api/v1/instances`, or the reason it is refused. */
export function readBoardQuery(
  read: (name: string) => string | undefined,
  now: number = Date.now()
): BoardQuery | { readonly error: string } {
  const text = (name: string): string | undefined => {
    const value = read(name)?.trim()
    return value === undefined || value === '' ? undefined : value
  }
  const list = (name: string): readonly string[] => [
    ...new Set((text(name) ?? '').split(',').flatMap((part) => part.trim() || [])),
  ]
  const states = list('state')
  if (!states.every((state) => BOARD_FILTERS.includes(state as BoardFilter))) {
    return { error: `state is one or more of ${BOARD_FILTERS.join(', ')}` }
  }
  const named = text('sort') ?? 'age'
  const field = named.startsWith('field:') ? named.slice('field:'.length) : undefined
  const sorts: readonly string[] = [...BOARD_SORTS, ...COLUMN_SORTS]
  if (field === undefined ? !sorts.includes(named) : field === '') {
    return { error: `sort is one of ${sorts.join(', ')}, or field: and the key of a field` }
  }
  const order = text('order')
  if (order !== undefined && order !== 'asc' && order !== 'desc') {
    return { error: 'order is asc or desc' }
  }
  const fields = list('fields')
  if (fields.length > MAX_FIELDS) return { error: `fields names at most ${MAX_FIELDS} fields` }
  if ((fields.length > 0 || field !== undefined) && text('flow') === undefined) {
    return { error: 'the fields of a form need flow' }
  }
  const zone = text('zone')
  if (zone !== undefined && !isZone(zone)) return { error: 'zone is a time zone, as Europe/Paris' }
  const range = (name: string) =>
    rangeOf(text(`${name}From`), text(`${name}To`), now, zone ?? 'UTC')
  const [due, updated, submitted] = [range('due'), range('updated'), range('submitted')]
  if (due === null || updated === null || submitted === null) {
    return {
      error:
        'a time is a day, as YYYY-MM-DD or today+7, or milliseconds, and a range ends after it starts',
    }
  }
  const returned = text('returned')
  if (returned !== undefined && returned !== '1') return { error: 'returned is 1' }
  const limit = Number(text('limit') ?? DEFAULT_LIMIT)
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return { error: `limit is a whole number from 1 to ${MAX_LIMIT}` }
  }
  const cursor = text('cursor')
  const after = cursor === undefined ? undefined : decodeCursor(cursor)
  if (cursor !== undefined && after === undefined) {
    return { error: 'the cursor is not one that this list answered' }
  }
  const only = (name: 'flow' | 'step' | 'holder' | 'starter' | 'assignee' | 'q') => {
    const value = text(name)
    return value === undefined ? {} : { [name]: value }
  }
  return {
    ...only('flow'),
    ...only('step'),
    ...only('holder'),
    ...only('starter'),
    ...only('assignee'),
    ...only('q'),
    ...(states.length === 0 ? {} : { states: states as BoardFilter[] }),
    ...(due === undefined ? {} : { due }),
    ...(updated === undefined ? {} : { updated }),
    ...(submitted === undefined ? {} : { submitted }),
    ...(returned === undefined ? {} : { returned: true }),
    ...(zone === undefined ? {} : { zone }),
    sort: field === undefined ? (named as BoardSort | ColumnSort) : { field },
    ...(order === undefined ? {} : { order }),
    fields,
    limit,
    ...(after === undefined ? {} : { after }),
  }
}

/** Two ends of a range: whole days in a zone or exact times. Null when it is not one. */
function rangeOf(
  first: string | undefined,
  last: string | undefined,
  now: number,
  zone: string
): Range | undefined | null {
  if (first === undefined && last === undefined) return undefined
  const time = (text: string, end: boolean): number => {
    if (/^\d{10,15}$/.test(text)) return Number(text)
    const day = readDay(text, now, zone)
    if (day === undefined) return Number.NaN
    return end ? startOfDay(day + 1, zone) - 1 : startOfDay(day, zone)
  }
  const from = first === undefined ? undefined : time(first, false)
  const to = last === undefined ? undefined : time(last, true)
  if (Number.isNaN(from) || Number.isNaN(to) || (from ?? -Infinity) > (to ?? Infinity)) return null
  return { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) }
}

function within(at: number | undefined, range: Range): boolean {
  return at !== undefined && at >= (range.from ?? -Infinity) && at <= (range.to ?? Infinity)
}

/**
 * Whether a row is of the kinds that a query names. A request that came back is
 * a draft again, so the list leaves it out unless it asks who has to act.
 */
export function ofKind(row: BoardRow, query: BoardFilters): boolean {
  if (query.states === undefined && query.assignee !== undefined && isReturned(row)) return true
  return matchesFilters(row, query.states)
}

/** Another view of the list: which rows it holds, what it counts and what each row says beside. */
export type ListLens = {
  readonly keep: (row: BoardRow) => boolean
  readonly counts: (rows: readonly BoardRow[]) => Readonly<Record<string, number>>
  readonly more: (row: BoardRow) => object
}

/** One page of the submissions that the principal may read (VT-7, I8). */
export async function listSubmissions(
  pool: Pool,
  reader: BoardReader,
  query: BoardQuery,
  lensOf?: (read: Readable, requests: RequestIndex) => ListLens
) {
  // The position comes first: what lands during the read counts as unseen (I5).
  const seq = await readHead(pool)
  const { read, rows, names, requests } = await filteredRows(pool, reader, query)
  const lens = lensOf?.(read, requests)
  const matching = rows.filter((row) =>
    lens === undefined || query.states !== undefined
      ? ofKind(row, query) && (lens?.keep(row) ?? true)
      : lens.keep(row)
  )
  const me = read.reader
  const controls = controlsOf(read)
  const cellOf = async (): Promise<BoardSort | SortCell> => {
    const { sort, zone } = query
    if (zone !== undefined && (sort === 'submitted' || sort === 'due' || sort === 'updated')) {
      return dayCell(sort, zone, reader.now, requests)
    }
    if (BOARD_SORTS.includes(sort as BoardSort)) return sort as BoardSort
    if (typeof sort === 'object') {
      return (row) => {
        const value = requests.valuesFor(me, row.id)[sort.field]
        if (typeof value === 'number') return value
        const text = String(valueCell(value) ?? '')
        return controls.get(sort.field) === 'user' ? (requests.nameOf(text) ?? text) : text
      }
    }
    if (sort === 'requester' || sort === 'assignee') await names.load(matching.flatMap(peopleOf))
    return (row) => columnOf(row, sort as ColumnSort, names.of, requests, me)
  }
  const page = pageRows(matching, { ...query, order: orderOf(query), sort: await cellOf() })
  const shown = await asShown(pool, read, requests, page.items, reader.now)
  await names.load([...shown.flatMap(peopleOf), ...read.away.map(({ standIn }) => standIn)])
  const talked = await commentCounts(pool, reader.principal.id, read.grants, countedOf(read, shown))
  return {
    items: shown.map((row) => ({
      ...submissionOf(row, read, names.of, reader.timeZone),
      subject: requests.subjectFor(me, row.id),
      ...amountFor(row, read, requests),
      ...lens?.more(row),
      ...(query.fields.length === 0
        ? {}
        : {
            fields: shownFields(query.fields, requests.valuesFor(me, row.id), controls, requests),
          }),
      ...talked.get(row.id),
    })),
    total: matching.length,
    counts: lens?.counts(rows) ?? countRows(rows),
    seq,
    ...(page.next === undefined ? {} : { nextCursor: encodeCursor(page.next) }),
  }
}

/** The newest number and the newest change come first; every other column starts at its beginning. */
function orderOf({ sort, order, zone }: BoardQuery): SortOrder | undefined {
  const newest = sort === 'number' || sort === 'updated'
  return order ?? (newest || (zone !== undefined && sort === 'submitted') ? 'desc' : undefined)
}

/**
 * A time as a table shows it: the day, so the rows of one day stand by their
 * number. A row of today shows its hour and a late one how long it is late, so
 * these stand by the exact time.
 */
function dayCell(
  column: 'submitted' | 'due' | 'updated',
  zone: string,
  now: number,
  requests: RequestIndex
): SortCell {
  const today = dayOf(now, zone)
  return (row) => {
    const at = { submitted: row.submittedAt, due: row.dueAt, updated: row.updatedAt }[column]
    if (at === undefined) return undefined
    const day = dayOf(at, zone)
    const exact = day === today || (column === 'due' && at < now)
    return `${day} ${exact ? at : (requests.get(row.id)?.ordinal ?? 0)}`
  }
}

/** The states in the order of a request's life. */
const STATES = ['draft', 'waiting', 'in-progress', 'done', 'rejected', 'withdrawn', 'cancelled']

/** What a row shows in one column, as the list sorts it. */
function columnOf(
  row: BoardRow,
  column: ColumnSort,
  nameOf: (id: string) => string,
  requests: RequestIndex,
  reader: Reader
): string | number | undefined {
  switch (column) {
    case 'number':
      return requests.get(row.id)?.ordinal
    case 'subject':
      return requests.subjectFor(reader, row.id)
    case 'form':
      return requests.titleOf(row.flow)
    case 'requester':
      return nameOf(row.starter ?? '')
    case 'state':
      return STATES.indexOf(row.result === 'rejected' ? 'rejected' : row.state)
    case 'step':
      return matchesFilter(row, 'waiting') ? row.currentStep : undefined
    case 'assignee': {
      const person = row.holder ?? row.assignees[0]
      return person === undefined ? undefined : nameOf(person)
    }
    case 'updated':
      return row.updatedAt
  }
}

/** The control of each field in the versions that the rows run on. */
function controlsOf(read: Readable): ReadonlyMap<string, ControlType> {
  return new Map(
    [...read.versions.values()]
      .flatMap((version) => version.definition.steps.flatMap(fieldsOf))
      .map((field) => [field.key, field.control])
  )
}

/** The chosen answers of one row, as a table shows them: a person with their name, and no signature. */
function shownFields(
  keys: readonly string[],
  values: Readonly<Record<string, JsonValue>>,
  controls: ReadonlyMap<string, ControlType>,
  requests: RequestIndex
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    keys.flatMap((key) => {
      const value = values[key]
      const control = controls.get(key)
      if (value === undefined || value === null || control === 'signature') return []
      if (control !== 'user' || typeof value !== 'string') return [[key, value]]
      return [[key, { id: value, displayName: requests.nameOf(value) ?? value }]]
    })
  )
}

/** The rows that the principal may read, narrowed by every filter but the state (VT-7, VT-9, I8). */
export async function filteredRows(pool: Pool, reader: BoardReader, query: BoardFilters) {
  const read = await readable(pool, reader, query.flow)
  const me = (id: string): string => (id === 'me' ? reader.principal.id : id)
  const names = nameSource(pool, reader)
  const requests = await readRequests(pool)
  // The open rows need their events: the age and the due time decide the
  // counts and the order. The rest get theirs when a page shows them.
  const events = await readInstanceEvents(
    pool,
    read.instances.filter(isOpen).map((instance) => instance.instanceId)
  )
  let rows = read.instances.flatMap((instance) => rowOf(instance, read, events, reader.now))
  if (query.step !== undefined) {
    rows = rows.filter((row) => matchesFilter(row, 'waiting') && row.currentStep === query.step)
  }
  if (query.holder !== undefined) {
    const holder = me(query.holder)
    rows = rows.filter((row) => row.holder === holder)
  }
  if (query.starter !== undefined) {
    const starter = me(query.starter)
    rows = rows.filter((row) => row.starter === starter)
  }
  if (query.assignee !== undefined) {
    const person = query.assignee === 'unassigned' ? undefined : me(query.assignee)
    rows = rows.filter((row) => isAssigned(row, person, reader.principal.id))
  }
  const { due, updated, submitted } = query
  if (due !== undefined) rows = rows.filter((row) => within(row.dueAt, due))
  if (updated !== undefined) rows = rows.filter((row) => within(row.updatedAt, updated))
  if (submitted !== undefined) rows = rows.filter((row) => within(row.submittedAt, submitted))
  if (query.returned === true) rows = rows.filter((row) => row.revisions > 0)
  const text = query.q
  if (text !== undefined) {
    await names.load(rows.map((row) => row.starter ?? ''))
    const words = searchTerms(text)
    rows = rows.filter((row) => {
      const starter = names.of(row.starter ?? '')
      if (matchesText(row, text, starter)) return true
      // The subject of a reader takes the rules of the form, so a first look comes before it.
      const entry = requests.get(row.id)
      if (entry === undefined || !foldedHolds(words, requests.wordsOf(entry))) return false
      return holdsTerms(words, [requests.subjectFor(read.reader, row.id)])
    })
  }
  return { read, rows, names, requests }
}

/** What each person has open across the flows (AS-2), for the administrator's list of people (ID-6). */
export async function readOpenWork(pool: Pool): Promise<ReturnType<typeof openWork>> {
  const [tasks, changes] = await Promise.all([
    readOpenTasks(pool),
    readEventsOfTypes(pool, [TEAM_CHANGE_TYPE]),
  ])
  return openWork(tasks, teamResolver(changes))
}

/** The open tasks that one person holds, decides on or may take, with how many others could (AS-2, AS-4). */
export async function readOpenWorkOf(
  pool: Pool,
  person: string
): Promise<
  readonly { readonly instanceId: string; readonly step: string; readonly others: number }[]
> {
  const [tasks, changes] = await Promise.all([
    readOpenTasks(pool),
    readEventsOfTypes(pool, [TEAM_CHANGE_TYPE]),
  ])
  const teams = teamResolver(changes)
  return tasks.flatMap(({ instanceId, step, holder, assignees }) => {
    const parts = new Map<string, Set<string>>()
    for (const { part = '', target, members } of assignees) {
      const live = 'team' in target ? teams(target) : []
      const people = parts.get(part) ?? new Set()
      parts.set(part, people)
      for (const one of live.length > 0 ? live : members) people.add(one)
    }
    const mine = [...parts.values()].filter((people) => people.has(person))
    if (holder !== person && !(holder === undefined && mine.length > 0)) return []
    // Where the person decides for two parts, the one with the fewest others needs the care (WF-6).
    const others =
      mine.length > 0 ? mine : [new Set([...parts.values()].flatMap((all) => [...all]))]
    return [
      {
        instanceId,
        step,
        others: Math.min(...others.map((people) => people.size - (people.has(person) ? 1 : 0))),
      },
    ]
  })
}

/** The board of one flow (VT-7), or undefined when no version of it is published. */
export async function readFlowBoard(pool: Pool, reader: BoardReader, slug: string) {
  const newest = await readNewestVersion(pool, slug)
  if (newest === undefined) return undefined
  const read = await readable(pool, reader, slug)
  const events = await readInstanceEvents(
    pool,
    read.instances.map((instance) => instance.instanceId)
  )
  const rows = read.instances.flatMap((instance) => rowOf(instance, read, events, reader.now))
  const passes = read.instances.flatMap((instance) => {
    const version = versionOf(instance, read.versions)
    return version === undefined
      ? []
      : passesOf(version.definition, events.get(instance.instanceId) ?? [])
  })
  return {
    grants: read.grants,
    readable: rows.length,
    board: {
      slug,
      ...(newest.title === undefined ? {} : { title: newest.title }),
      version: newest.version,
      ...flowBoard(newest.definition, rows, passes, reader.now),
    },
  }
}

/** What the principal may read of one flow, or of all. */
export type Readable = {
  readonly grants: Reader['grants']
  readonly instances: readonly BoardInstance[]
  readonly versions: ReadonlyMap<string, BoardVersion>
  /** The members a team holds now (AS-4), for the people a row names. */
  readonly teams: TargetResolver
  /** The principal with their grants and their own teams and groups of now, for what they may read (I8). */
  readonly reader: Reader
  /** Who is away now (AS-8), for the people a row names. */
  readonly away: readonly Absence[]
}

/** Load the instances and keep the ones that the engine lets the principal read (I8). */
export async function readable(pool: Pool, reader: BoardReader, flow?: string): Promise<Readable> {
  const { principal } = reader
  const { agent } = principal
  const [all, configuration] = await Promise.all([
    readBoardInstances(pool, principal.id, flow),
    readEventsOfTypes(pool, [GRANT_CHANGE_TYPE, TEAM_CHANGE_TYPE, ...ABSENCE_TYPES]),
  ])
  // Every list, count, export and report starts here, so an agent of one form
  // learns of no other one (AG-1).
  const candidates =
    agent === undefined ? all : all.filter((instance) => coversFlow(agent, instance.flow))
  const standing = await rightsNow(pool, configuration, reader.now, principal.id)
  const own = readerOf(principal, configuration, standing)
  const versions = await readBoardVersions(pool, [
    ...new Set(candidates.map((instance) => instance.definitionVersion)),
  ])
  // What the reader has in the place of somebody who is away comes first, because it lets them read (AS-8).
  const theirs = candidates.map((instance) => {
    const definition = versionOf(instance, versions)?.definition
    return definition === undefined
      ? instance
      : withStanding(instance, instance.flow, definition, standing)
  })
  const instances = readableInstances(own.id, theirs, {
    ...own,
    definitionOf: (instance) => versionOf(instance, versions)?.definition,
  })
  const teams = teamResolver(configuration)
  const away = awayAt(configuration, reader.now)
  return { grants: own.grants, instances, versions, teams, reader: own, away }
}

/** An instance with the live targets that name the reader now (AS-4), as the read of one request has it. */
export function asRead(
  instance: BoardInstance,
  read: Pick<Readable, 'reader' | 'versions'>
): BoardInstance {
  const definition = versionOf(instance, read.versions)?.definition
  return definition === undefined ? instance : asReadBy(read.reader, instance, definition)
}

export function versionOf(
  instance: BoardInstance,
  versions: ReadonlyMap<string, BoardVersion>
): BoardVersion | undefined {
  return versions.get(boardVersionKey(instance.flow, instance.definitionVersion))
}

/** The row of one instance; none when the store lacks the version it runs on. */
export function rowOf(
  instance: BoardInstance,
  read: Readable,
  events: Awaited<ReturnType<typeof readInstanceEvents>>,
  now: number,
  known?: Readonly<Record<string, JsonValue>>
): readonly BoardRow[] {
  const version = versionOf(instance, read.versions)
  if (version === undefined) return []
  return [
    boardRow(instance, {
      definition: version.definition,
      log: events.get(instance.instanceId) ?? [],
      now,
      resolve: read.teams,
      reader: read.reader.id,
      ...(known === undefined ? {} : { known }),
    }),
  ]
}

/** What the unread count of the shown rows reads (VT-8): each was authorized by `readable`. */
function countedOf(
  read: Readable,
  rows: readonly BoardRow[]
): ReadonlyMap<string, CountedInstance> {
  const shown = new Set(rows.map((row) => row.id))
  return new Map(
    read.instances.flatMap((instance) => {
      const version = shown.has(instance.instanceId)
        ? versionOf(instance, read.versions)
        : undefined
      return version === undefined
        ? []
        : [
            [
              instance.instanceId,
              {
                instance: asRead(instance, read),
                flow: instance.flow,
                definition: version.definition,
              },
            ],
          ]
    })
  )
}

/**
 * The rows of a page as the reader has them: with the step states of the
 * finished ones, whose events the list left out, and with the coming steps that
 * the answers which the reader may see leave out (VT-2, I8).
 */
async function asShown(
  pool: Pool,
  read: Readable,
  requests: RequestIndex,
  rows: readonly BoardRow[],
  now: number
): Promise<readonly BoardRow[]> {
  const byId = new Map(read.instances.map((instance) => [instance.instanceId, instance]))
  const events = await readInstanceEvents(
    pool,
    rows.map((row) => row.id)
  )
  return rows.map((row) => {
    const instance = byId.get(row.id)
    if (instance === undefined || !events.has(row.id)) return row
    return rowOf(instance, read, events, now, requests.valuesFor(read.reader, row.id))[0] ?? row
  })
}

/** What a row is worth, from the answers that the reader may see (FM-1, I8). */
function amountFor(row: BoardRow, { versions, reader }: Readable, requests: RequestIndex) {
  const version = versions.get(boardVersionKey(row.flow, row.definitionVersion))
  const amount =
    version === undefined
      ? undefined
      : amountOf(version.definition, requests.valuesFor(reader, row.id))
  return amount === undefined ? {} : { amount }
}

/** One row as the API answers it: names beside the ids. */
function submissionOf(
  row: BoardRow,
  { versions, away }: Pick<Readable, 'versions' | 'away'>,
  nameOf: (id: string) => string,
  timeZone: string
) {
  const { flow, definitionVersion, starter, holder, assignees, parts, standsFor, ...rest } = row
  const version = versions.get(boardVersionKey(flow, definitionVersion))
  const person = (id: string) => ({ id, displayName: nameOf(id) })
  // Whom the open step waits for, with who stands in while they are away (AS-8).
  const waited = (id: string) => {
    const absence = absenceOf(away, id, flow)
    return absence === undefined
      ? person(id)
      : {
          ...person(id),
          away: { until: dayName(absence.until - 1, timeZone), standIn: person(absence.standIn) },
        }
  }
  return {
    ...rest,
    flowSlug: flow,
    ...(version?.title === undefined ? {} : { flowTitle: version.title }),
    version: version?.version ?? 0,
    starter: person(starter ?? ''),
    ...(holder === undefined ? {} : { holder: waited(holder) }),
    ...(standsFor === undefined ? {} : { standsFor: person(standsFor) }),
    assignees: assignees.slice(0, SHOWN_ASSIGNEES).map(waited),
    assigneeCount: assignees.length,
    ...(parts === undefined
      ? {}
      : {
          parts: parts.map(({ pending, ...part }) => ({
            ...part,
            assignees: pending.slice(0, SHOWN_ASSIGNEES).map(person),
            assigneeCount: pending.length,
          })),
        }),
  }
}

/** The people whose names one row shows. */
function peopleOf(row: BoardRow): readonly string[] {
  const { starter = '', holder = '', standsFor = '', assignees, parts = [] } = row
  return [
    starter,
    holder,
    standsFor,
    ...assignees.slice(0, SHOWN_ASSIGNEES),
    ...parts.flatMap(({ pending }) => pending.slice(0, SHOWN_ASSIGNEES)),
  ]
}

/** The names the directory answered, kept a while so a list does not ask again for each row. */
const directoryNames = new Map<string, { readonly name: string; readonly until: number }>()
const NAME_KEPT_MS = 10 * 60_000
const LOOKUPS_PER_READ = 40

/**
 * The names of the people in one read (ID-4): the profile cache, which holds
 * everyone who signed in, then the directory. A person that neither names
 * shows as their id, and a directory that is down costs a name, not the list.
 */
export function nameSource(pool: Pool, reader: BoardReader) {
  const names = new Map<string, string>()
  return {
    of: (id: string): string => names.get(id) ?? id,
    load: async (ids: readonly string[]): Promise<void> => {
      const wanted = [...new Set(ids)].filter((id) => id !== '' && !names.has(id))
      for (const [id, name] of await readDisplayNames(pool, wanted)) names.set(id, name)
      const missing = wanted.filter((id) => {
        const kept = directoryNames.get(id)
        if (names.has(id)) return false
        if (kept === undefined || kept.until <= reader.now) return true
        names.set(id, kept.name)
        return false
      })
      await Promise.all(
        missing.slice(0, LOOKUPS_PER_READ).map(async (id) => {
          const user = await reader.lookup(id).catch(() => undefined)
          const name = user?.displayName ?? id
          names.set(id, name)
          directoryNames.set(id, { name, until: reader.now + NAME_KEPT_MS })
        })
      )
    },
  }
}

function encodeCursor(cursor: BoardCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url')
}

function decodeCursor(text: string): BoardCursor | undefined {
  try {
    return readCursor(JSON.parse(Buffer.from(text, 'base64url').toString('utf8')))
  } catch {
    return undefined
  }
}
