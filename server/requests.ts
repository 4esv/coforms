// VT-7, I4, I5, I8, ADR 0026: what the server knows of every request, held in
// memory and brought up to date by what changed since the last read.
//
// The search and the subject of a list read the answers of many requests. The
// projections hold them, and every change to a row takes the `seq` of its
// event, so a read asks PostgreSQL only for the rows that are newer than the
// ones it holds. The index authorizes nothing: each caller asks the engine
// about the reader before it shows a row (I8).

import type { Hono } from 'hono'
import type { Pool } from 'pg'
import type { FlowDefinition, JsonValue } from '../engine/definition.js'
import type { Assignee, Instance } from '../engine/instance.js'
import { refreshLive } from '../engine/instances.js'
import type { Event } from '../engine/operation.js'
import { answersText, requestNumber, requestOrdinal, subjectOf } from '../engine/request.js'
import type { StatusContext } from '../engine/status.js'
import { ACTED } from '../engine/visibility.js'
import { boardVersionKey, readBoardVersions } from './db.js'
import type { Reader } from './reader.js'

/** One request as the projections hold it. */
export type RequestEntry = {
  readonly id: string
  readonly number: string
  readonly flow: string
  readonly definitionVersion: string
  readonly starter?: string
  readonly status: string
  readonly submitted: boolean
  readonly currentStep?: string
  readonly result?: string
  readonly values: Readonly<Record<string, JsonValue>>
  /** Every answer in lower case, for a first look. It is never shown. */
  readonly text: string
}

type Rows<T> = { rows: Map<string, T>; seq: number }

type Held = {
  /** The newest event of the last read: a demo that started again has another log (ID-7). */
  head: { readonly seq: number; readonly operationId: string } | undefined
  requests: Rows<RequestEntry>
  /** The people that each task reached, by request and step. */
  tasks: Map<string, Map<string, readonly Assignee[]>>
  taskSeq: number
  /** The events by which a person took part in a step, by request: a step stays theirs to read (ADR 0021). */
  acted: Map<string, Event[]>
  actedSeq: number
  names: Rows<{ readonly displayName: string }>
  versions: Map<string, FlowDefinition>
  turn: Promise<unknown>
}

/** The requests of one read, and what a row says about them. */
export type RequestIndex = {
  readonly get: (id: string) => RequestEntry | undefined
  readonly all: () => Iterable<RequestEntry>
  /** The tasks that a request has reached, with the people of each. */
  readonly assignees: (id: string) => readonly Assignee[]
  readonly titleOf: (flow: string) => string
  /** The fixed words that the subject of a request can have, in lower case: the form and its template. */
  readonly wordsOf: (id: string) => string
  readonly nameOf: (principal: string) => string | undefined
  /** What the request is about, for one reader who may read it (I8). */
  readonly subjectFor: (reader: Reader, id: string) => string
}

const held = new WeakMap<Pool, Held>()

/** The requests of the store as they are now. */
export async function readRequests(pool: Pool): Promise<RequestIndex> {
  const state: Held = held.get(pool) ?? {
    head: undefined,
    requests: { rows: new Map(), seq: -1 },
    tasks: new Map(),
    taskSeq: -1,
    acted: new Map(),
    actedSeq: -1,
    names: { rows: new Map(), seq: -1 },
    versions: new Map(),
    turn: Promise.resolve(),
  }
  held.set(pool, state)
  // One read at a time brings the index up to date, and each caller waits for
  // a read that began after its own request, so it sees its own writes.
  const mine = state.turn.then(() => refresh(pool, state))
  state.turn = mine.catch(() => undefined)
  const titles = await mine
  const { rows } = state.requests
  const index: RequestIndex = {
    get: (id) => rows.get(id),
    all: () => rows.values(),
    assignees: (id) => [...(state.tasks.get(id)?.values() ?? [])].flat(),
    titleOf: (flow) => titles.get(flow) ?? flow,
    wordsOf: (id) => {
      const entry = rows.get(id)
      if (entry === undefined) return ''
      const version = boardVersionKey(entry.flow, entry.definitionVersion)
      const template = state.versions.get(version)?.title ?? ''
      return `${titles.get(entry.flow) ?? entry.flow}\n${template}`.toLowerCase()
    },
    nameOf: (principal) => state.names.rows.get(principal)?.displayName,
    subjectFor: (reader, id) => {
      const entry = rows.get(id)
      if (entry === undefined) return ''
      const form = titles.get(entry.flow) ?? entry.flow
      const definition = state.versions.get(boardVersionKey(entry.flow, entry.definitionVersion))
      if (definition === undefined) return form
      return subjectOf(reader.id, {
        ...asRead(entry, definition, reader, state),
        form,
        reached: state.tasks.get(id)?.keys() ?? [],
        nameOf: (person) => state.names.rows.get(person)?.displayName,
      })
    },
  }
  return index
}

/** One request as the engine reads it for one reader, with their live teams and groups (AS-4). */
function asRead(
  entry: RequestEntry,
  definition: FlowDefinition,
  reader: Reader,
  { tasks, acted }: Held
): { readonly instance: Instance; readonly context: StatusContext } {
  const { id, flow, definitionVersion, starter, submitted, values } = entry
  const instance: Instance = {
    instanceId: id,
    definitionVersion,
    ...(starter === undefined ? {} : { starter }),
    submitted,
    values,
    assignees: [...(tasks.get(id)?.values() ?? [])].flat(),
    connectorCalls: [],
  }
  return {
    instance: refreshLive(instance, reader.resolve, definition),
    context: { flow, definition, log: acted.get(id) ?? [], grants: reader.grants },
  }
}

type InstanceRow = {
  id: string
  number: number | null
  flow_slug: string
  definition_version: string
  starter: string | null
  status: string
  submitted: boolean
  current_step: string | null
  result: string | null
  values: Record<string, JsonValue>
  seq: string
}

async function refresh(pool: Pool, state: Held): Promise<ReadonlyMap<string, string>> {
  const [counted, instances, tasks, acted, people, flows] = await Promise.all([
    pool.query<{ requests: number; held: string | null; seq: string; operation_id: string }>(
      `select (select count(*)::int from instances) as requests,
              (select operation_id from events where seq = $1) as held, seq, operation_id
       from events order by events.seq desc limit 1`,
      [state.head?.seq ?? 0]
    ),
    readInstances(pool, state.requests.seq),
    readTasks(pool, state.taskSeq),
    readActed(pool, state.actedSeq),
    pool.query<{ id: string; display_name: string; seq: string }>(
      'select id, display_name, seq from principals where seq > $1',
      [state.names.seq]
    ),
    pool.query<{ slug: string; title: string | null }>('select slug, title from flows'),
  ])
  takeInstances(state, instances)
  takeTasks(state, tasks)
  takeActed(state, acted)
  for (const row of people.rows) {
    state.names.rows.set(row.id, { displayName: row.display_name })
    state.names.seq = Math.max(state.names.seq, Number(row.seq))
  }
  // A demo that was cleared takes rows away and leaves no newer one (DE-4), and one
  // that started again has other events (ID-7). An append between the two reads
  // looks like the first and costs one full read.
  const [now] = counted.rows
  const another = state.head !== undefined && now?.held !== state.head.operationId
  state.head = now && { seq: Number(now.seq), operationId: now.operation_id }
  if (another || state.requests.rows.size !== (now?.requests ?? 0)) {
    state.requests = { rows: new Map(), seq: -1 }
    state.tasks = new Map()
    state.taskSeq = -1
    state.acted = new Map()
    state.actedSeq = -1
    takeInstances(state, await readInstances(pool, -1))
    takeTasks(state, await readTasks(pool, -1))
    takeActed(state, await readActed(pool, -1))
  }
  const missing = new Set<string>()
  for (const { flow, definitionVersion } of state.requests.rows.values()) {
    if (!state.versions.has(boardVersionKey(flow, definitionVersion)))
      missing.add(definitionVersion)
  }
  // A published version never changes (DF-2), so it is read once.
  for (const [key, version] of await readBoardVersions(pool, [...missing])) {
    state.versions.set(key, version.definition)
  }
  return new Map(flows.rows.map((row) => [row.slug, row.title ?? row.slug]))
}

async function readInstances(pool: Pool, after: number): Promise<readonly InstanceRow[]> {
  const result = await pool.query<InstanceRow>(
    `select i.id, n.number, i.flow_slug, i.definition_version, i.starter, i.status, i.submitted,
            i.current_step, i.result, i.values, i.seq
     from instances i left join request_numbers n on n.instance_id = i.id
     where i.seq > $1`,
    [after]
  )
  return result.rows
}

function takeInstances(state: Held, rows: readonly InstanceRow[]): void {
  for (const row of rows) {
    state.requests.rows.set(row.id, {
      id: row.id,
      number: row.number === null ? row.id : `REQ-${row.number}`,
      flow: row.flow_slug,
      definitionVersion: row.definition_version,
      ...(row.starter === null ? {} : { starter: row.starter }),
      status: row.status,
      submitted: row.submitted,
      ...(row.current_step === null ? {} : { currentStep: row.current_step }),
      ...(row.result === null ? {} : { result: row.result }),
      values: row.values,
      text: answersText(row.values),
    })
    state.requests.seq = Math.max(state.requests.seq, Number(row.seq))
  }
}

type TaskRow = { instance_id: string; step: string; assignees: readonly Assignee[]; seq: string }

async function readTasks(pool: Pool, after: number): Promise<readonly TaskRow[]> {
  const result = await pool.query<TaskRow>(
    'select instance_id, step, assignees, seq from tasks where seq > $1',
    [after]
  )
  return result.rows
}

function takeTasks(state: Held, rows: readonly TaskRow[]): void {
  for (const row of rows) {
    const steps = state.tasks.get(row.instance_id) ?? new Map<string, readonly Assignee[]>()
    steps.set(row.step, row.assignees)
    state.tasks.set(row.instance_id, steps)
    state.taskSeq = Math.max(state.taskSeq, Number(row.seq))
  }
}

type ActedRow = { seq: string; id: string; type: string; actor: string | null; step: string | null }

async function readActed(pool: Pool, after: number): Promise<readonly ActedRow[]> {
  const result = await pool.query<ActedRow>(
    `select seq, payload->>'instanceId' as id, type, actor, payload->>'step' as step
     from events where seq > $1 and type = any($2::text[]) order by seq`,
    [after, [...ACTED]]
  )
  return result.rows
}

function takeActed(state: Held, rows: readonly ActedRow[]): void {
  for (const { seq, id, type, actor, step } of rows) {
    const own = state.acted.get(id) ?? []
    own.push({
      seq: Number(seq),
      operationId: '',
      type,
      at: 0,
      ...(actor === null ? {} : { actor }),
      payload: { instanceId: id, ...(step === null ? {} : { step }) },
    })
    state.acted.set(id, own)
    state.actedSeq = Number(seq)
  }
}

/** The id of the request that a text names: the one of its number, or the text itself (ADR 0026). */
export async function requestId(pool: Pool, text: string): Promise<string> {
  const ordinal = requestOrdinal(text)
  if (ordinal === undefined) return text
  const result = await pool.query<{ instance_id: string }>(
    'select instance_id from request_numbers where number = $1',
    [Number(requestNumber(ordinal).slice('REQ-'.length))]
  )
  return result.rows[0]?.instance_id ?? text
}

/** The numbers of some requests, by id. */
export async function readNumbers(
  pool: Pool,
  ids: readonly string[]
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map()
  const result = await pool.query<{ instance_id: string; number: number }>(
    'select instance_id, number from request_numbers where instance_id = any($1::text[])',
    [ids]
  )
  return new Map(result.rows.map((row) => [row.instance_id, `REQ-${row.number}`]))
}

const INSTANCE_PATH = /^(\/api\/v1\/instances\/)([^/]+)(.*)$/

/**
 * Accept a number wherever a path or the `instance` query names a request
 * (ADR 0026). The request then runs as if it had carried the id, so every route
 * authorizes it as it does today (I8). An unknown number stays as it is, and
 * the route answers that it knows no such request.
 */
export function mountRequestNumbers(app: Hono, pool: Pool): void {
  app.use('/api/v1/*', async (c, next) => {
    const url = new URL(c.req.url)
    const path = INSTANCE_PATH.exec(url.pathname)
    const named = path?.[2]
    const filter = url.searchParams.get('instance')
    let changed = false
    if (path !== null && named !== undefined && requestOrdinal(named) !== undefined) {
      const id = await requestId(pool, named)
      url.pathname = `${path[1]}${encodeURIComponent(id)}${path[3]}`
      changed = id !== named
    }
    if (filter !== null && requestOrdinal(filter) !== undefined) {
      const id = await requestId(pool, filter)
      url.searchParams.set('instance', id)
      changed ||= id !== filter
    }
    if (!changed) return next()
    const { method, headers, body, signal } = c.req.raw
    const init = { method, headers, signal, ...(body === null ? {} : { body, duplex: 'half' }) }
    return app.fetch(new Request(url, init), c.env)
  })
}
