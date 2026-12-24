// Issue #292, VT-7, VT-4, I8, I12: the two board reads of the API. This module
// loads the projections, asks the engine which rows the principal may read and
// what they say (engine/board.ts), and adds the names people know. It decides
// no authorization and no number of its own (A9).
//
// The list reads the events of the open submissions, because the age and the
// due time come from them, and of the rows of one page. A finished submission
// that no page shows costs one projection row.

import type { Pool } from 'pg'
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
  isOpen,
  matchesFilter,
  matchesText,
  openWork,
  pageRows,
  passesOf,
  readableInstances,
  readCursor,
} from '../engine/board.js'
import { GRANT_CHANGE_TYPE } from '../engine/grants.js'
import { refreshLive } from '../engine/instances.js'
import type { TargetResolver } from '../engine/routing.js'
import { TEAM_CHANGE_TYPE } from '../engine/teams.js'
import { type CountedInstance, unseenByInstance } from './comments.js'
import {
  type BoardVersion,
  boardVersionKey,
  type Principal,
  readBoardInstances,
  readBoardVersions,
  readDisplayNames,
  readEventsOfTypes,
  readInstanceEvents,
  readNewestVersion,
  readOpenTasks,
} from './db.js'
import { type Reader, readerOf, teamResolver } from './reader.js'
import { type RequestIndex, readRequests } from './requests.js'

/** Who reads the board, when, and how the directory answers a name that the cache lacks. */
export type BoardReader = {
  readonly principal: Principal
  readonly now: number
  readonly lookup: (id: string) => Promise<{ readonly displayName: string } | undefined>
}

/** The filters of the list, as `readBoardQuery` accepted them. */
export type BoardQuery = {
  readonly flow?: string
  readonly step?: string
  readonly state?: BoardFilter
  readonly holder?: string
  readonly starter?: string
  readonly q?: string
  readonly sort: BoardSort
  readonly limit: number
  readonly after?: BoardCursor
}

/** The people one row names, at most this many. */
const SHOWN_ASSIGNEES = 8
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

/** Read the query of `GET /api/v1/instances`, or the reason it is refused. */
export function readBoardQuery(
  read: (name: string) => string | undefined
): BoardQuery | { readonly error: string } {
  const text = (name: string): string | undefined => {
    const value = read(name)?.trim()
    return value === undefined || value === '' ? undefined : value
  }
  const state = text('state')
  if (state !== undefined && !BOARD_FILTERS.includes(state as BoardFilter)) {
    return { error: `state is one of ${BOARD_FILTERS.join(', ')}` }
  }
  const sort = text('sort') ?? 'age'
  if (!BOARD_SORTS.includes(sort as BoardSort)) {
    return { error: `sort is one of ${BOARD_SORTS.join(', ')}` }
  }
  const limit = Number(text('limit') ?? DEFAULT_LIMIT)
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return { error: `limit is a whole number from 1 to ${MAX_LIMIT}` }
  }
  const cursor = text('cursor')
  const after = cursor === undefined ? undefined : decodeCursor(cursor)
  if (cursor !== undefined && after === undefined) {
    return { error: 'the cursor is not one that this list answered' }
  }
  const only = (name: 'flow' | 'step' | 'holder' | 'starter' | 'q') => {
    const value = text(name)
    return value === undefined ? {} : { [name]: value }
  }
  return {
    ...only('flow'),
    ...only('step'),
    ...only('holder'),
    ...only('starter'),
    ...only('q'),
    ...(state === undefined ? {} : { state: state as BoardFilter }),
    sort: sort as BoardSort,
    limit,
    ...(after === undefined ? {} : { after }),
  }
}

/** One page of the submissions that the principal may read (VT-7, I8). */
export async function listSubmissions(pool: Pool, reader: BoardReader, query: BoardQuery) {
  const { read, rows, names, requests } = await filteredRows(pool, reader, query)
  const matching = rows.filter((row) => matchesFilter(row, query.state))
  const page = pageRows(matching, query)
  const shown = await withHistory(pool, read, page.items, reader.now)
  await names.load(shown.flatMap(peopleOf))
  const unseen = await unseenByInstance(
    pool,
    reader.principal.id,
    read.grants,
    countedOf(read, shown)
  )
  return {
    items: shown.map((row) => {
      const newComments = unseen.get(row.id)
      const item = {
        ...submissionOf(row, read.versions, names.of),
        subject: requests.subjectFor(read.reader, row.id),
      }
      return newComments === undefined ? item : { ...item, newComments }
    }),
    total: matching.length,
    counts: countRows(rows),
    ...(page.next === undefined ? {} : { nextCursor: encodeCursor(page.next) }),
  }
}

/** The rows that the principal may read, narrowed by every filter but the state (VT-7, VT-9, I8). */
export async function filteredRows(
  pool: Pool,
  reader: BoardReader,
  query: Pick<BoardQuery, 'flow' | 'step' | 'holder' | 'starter' | 'q'>
) {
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
  const text = query.q
  if (text !== undefined) {
    await names.load(rows.map((row) => row.starter ?? ''))
    rows = rows.filter((row) => {
      const starter = names.of(row.starter ?? '')
      return (
        matchesText(row, text, starter) ||
        (maySubjectHold(requests, row.id, text) &&
          matchesText(row, text, starter, requests.subjectFor(read.reader, row.id)))
      )
    })
  }
  return { read, rows, names, requests }
}

/**
 * A first look at whether the subject of a request can hold a text, without its
 * rules: each word of the text is in an answer, the title of the form or its
 * template. The caller then reads the subject that the reader may see.
 */
export function maySubjectHold(requests: RequestIndex, id: string, text: string): boolean {
  const entry = requests.get(id)
  if (entry === undefined) return false
  const fixed = requests.wordsOf(id)
  const words = text.trim().toLowerCase().split(/\s+/)
  return words.every((word) => entry.text.includes(word) || fixed.includes(word))
}

/** What each person has open across the flows (AS-2), for the administrator's list of people (ID-6). */
export async function readOpenWork(pool: Pool): Promise<ReturnType<typeof openWork>> {
  const [tasks, changes] = await Promise.all([
    readOpenTasks(pool),
    readEventsOfTypes(pool, [TEAM_CHANGE_TYPE]),
  ])
  return openWork(tasks, teamResolver(changes))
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
}

/** Load the instances and keep the ones that the engine lets the principal read (I8). */
export async function readable(pool: Pool, reader: BoardReader, flow?: string): Promise<Readable> {
  const { principal } = reader
  const [candidates, configuration] = await Promise.all([
    readBoardInstances(pool, principal.id, flow),
    readEventsOfTypes(pool, [GRANT_CHANGE_TYPE, TEAM_CHANGE_TYPE]),
  ])
  const own = readerOf(principal, configuration)
  const versions = await readBoardVersions(pool, [
    ...new Set(candidates.map((instance) => instance.definitionVersion)),
  ])
  const instances = readableInstances(own.id, candidates, {
    ...own,
    definitionOf: (instance) => versionOf(instance, versions)?.definition,
  })
  const teams = teamResolver(configuration)
  return { grants: own.grants, instances, versions, teams, reader: own }
}

/** An instance with the live targets that name the reader now (AS-4), as the read of one request has it. */
export function asRead(
  instance: BoardInstance,
  read: Pick<Readable, 'reader' | 'versions'>
): BoardInstance {
  const definition = versionOf(instance, read.versions)?.definition
  return definition === undefined
    ? instance
    : refreshLive(instance, read.reader.resolve, definition)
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
  now: number
): readonly BoardRow[] {
  const version = versionOf(instance, read.versions)
  if (version === undefined) return []
  return [
    boardRow(instance, {
      definition: version.definition,
      log: events.get(instance.instanceId) ?? [],
      now,
      resolve: read.teams,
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

/** The rows of a page with the step states of the finished ones, whose events the list left out. */
async function withHistory(
  pool: Pool,
  read: Readable,
  rows: readonly BoardRow[],
  now: number
): Promise<readonly BoardRow[]> {
  const byId = new Map(read.instances.map((instance) => [instance.instanceId, instance]))
  const late = rows.filter((row) => !matchesFilter(row, 'waiting')).map((row) => row.id)
  const events = await readInstanceEvents(pool, late)
  return rows.map((row) => {
    const instance = byId.get(row.id)
    if (instance === undefined || !events.has(row.id)) return row
    return rowOf(instance, read, events, now)[0] ?? row
  })
}

/** One row as the API answers it: names beside the ids. */
function submissionOf(
  row: BoardRow,
  versions: ReadonlyMap<string, BoardVersion>,
  nameOf: (id: string) => string
) {
  const { flow, definitionVersion, starter, holder, assignees, ...rest } = row
  const version = versions.get(boardVersionKey(flow, definitionVersion))
  const person = (id: string) => ({ id, displayName: nameOf(id) })
  return {
    ...rest,
    flowSlug: flow,
    ...(version?.title === undefined ? {} : { flowTitle: version.title }),
    version: version?.version ?? 0,
    starter: person(starter ?? ''),
    ...(holder === undefined ? {} : { holder: person(holder) }),
    assignees: assignees.slice(0, SHOWN_ASSIGNEES).map(person),
    assigneeCount: assignees.length,
  }
}

/** The people whose names one row shows. */
function peopleOf(row: BoardRow): readonly string[] {
  return [row.starter ?? '', row.holder ?? '', ...row.assignees.slice(0, SHOWN_ASSIGNEES)]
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
