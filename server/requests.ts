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
import { coversFlow, narrowGrants } from '../engine/agents.js'
import { authorize } from '../engine/authorize.js'
import type { BoardInstance } from '../engine/board.js'
import type { FlowDefinition, JsonValue } from '../engine/definition.js'
import { exportedValues } from '../engine/export.js'
import type { Assignee, Instance } from '../engine/instance.js'
import type { Event } from '../engine/operation.js'
import {
  emailAnswers,
  requestNumber,
  requestOrdinal,
  subjectOf,
  subjectWords,
} from '../engine/request.js'
import { fold } from '../engine/search.js'
import { mayRead, type StatusContext } from '../engine/status.js'
import { EVENT_UNDONE } from '../engine/undo.js'
import { ACTED } from '../engine/visibility.js'
import { partNames } from '../engine/wording.js'
import {
  boardVersionKey,
  listFlowSummaries,
  numberMissedStarts,
  type Principal,
  readBoardVersions,
  readLog,
  STOOD_IN_TYPES,
  type TaskRound,
} from './db.js'
import { asReadBy, type Reader, readerOf } from './reader.js'
import { rightsNow } from './standing.js'

/** One request as the projections hold it. */
export type RequestEntry = {
  readonly id: string
  readonly number: string
  /** The digits of the number, for an order. */
  readonly ordinal: number
  readonly flow: string
  readonly definitionVersion: string
  readonly starter?: string
  readonly status: string
  readonly submitted: boolean
  readonly currentStep?: string
  readonly result?: string
  readonly values: Readonly<Record<string, JsonValue>>
}

/** What the store knows of one person (ID-4). */
export type Profile = { readonly id: string; readonly displayName: string; readonly email?: string }

/** The people of one task: whom it reached, who holds it, and the round of a group step (AS-7). */
type TaskEntry = {
  readonly assignees: readonly Assignee[]
  readonly holder?: string
  readonly round?: TaskRound
}

type Rows<T> = { rows: Map<string, T>; seq: number }

type Held = {
  /** The newest event of the last read: a demo that started again has another log (ID-7). */
  head: { readonly seq: number; readonly operationId: string } | undefined
  requests: Rows<RequestEntry>
  /** The people of each task, by request and step. */
  tasks: Map<string, Map<string, TaskEntry>>
  taskSeq: number
  /** The events by which a person took part in a step, by request: a step stays theirs to read (ADR 0021). */
  acted: Map<string, Event[]>
  /** The steps that somebody decided for a person who was away (AS-8), by request, with their events. */
  stood: Map<string, { readonly seq: number; readonly standIn: string; readonly step: string }[]>
  actedSeq: number
  names: Rows<Omit<Profile, 'id'>>
  /** The words of each entry, as long as its row, its form and its requester keep their names. */
  words: WeakMap<
    RequestEntry,
    { readonly form: string; readonly starter: string; readonly words: string }
  >
  versions: Map<string, FlowDefinition>
  turn: Promise<unknown>
}

/** The requests of one read, and what a row says about them. */
export type RequestIndex = {
  readonly get: (id: string) => RequestEntry | undefined
  readonly all: () => Iterable<RequestEntry>
  /** The n-th request that the installation started, counted from 1. It authorizes nothing. */
  readonly numbered: (ordinal: number) => RequestEntry | undefined
  readonly titleOf: (flow: string) => string
  /**
   * Every word that a search can find a request by, folded, for any reader: its
   * number, its requester and what its subject can hold. Never show it (I8).
   */
  readonly wordsOf: (entry: RequestEntry) => string
  readonly nameOf: (principal: string) => string | undefined
  /**
   * What the form of a request calls a step and an outcome of it (ADR 0032);
   * nothing for one without words. Parts of the step always have words (WF-6).
   */
  readonly labelsOf: (
    id: string | undefined,
    step: string | undefined,
    outcome?: string,
    parts?: readonly string[]
  ) => { readonly stepLabel?: string; readonly outcomeLabel?: string; readonly partLabel?: string }
  /** Everyone whose profile the store holds. */
  readonly people: () => readonly Profile[]
  /** Whether one reader may read a request, by the rule of its own read (I8, AC-5, AS-4). */
  readonly mayRead: (reader: Reader, id: string) => boolean
  /** The answers that one reader may see in the steps that the request has reached (FM-3, I8). */
  readonly valuesFor: (reader: Reader, id: string) => Readonly<Record<string, JsonValue>>
  /** What the request is about, for one reader who may read it (I8). */
  readonly subjectFor: (reader: Reader, id: string) => string
  /** The answers that an email to one reader may hold (SE-2, I8, ADR 0034). */
  readonly emailAnswersFor: (
    reader: Reader,
    id: string
  ) => readonly (readonly [label: string, value: string])[]
}

const held = new WeakMap<Pool, Held>()

/** What a first read, and a read of another log, starts from. */
function nothingHeld(): Pick<
  Held,
  'requests' | 'tasks' | 'taskSeq' | 'acted' | 'stood' | 'actedSeq' | 'names'
> {
  return {
    requests: { rows: new Map(), seq: -1 },
    tasks: new Map(),
    taskSeq: -1,
    acted: new Map(),
    stood: new Map(),
    actedSeq: -1,
    names: { rows: new Map(), seq: -1 },
  }
}

/** The requests of the store as they are now. */
export async function readRequests(pool: Pool): Promise<RequestIndex> {
  const state: Held = held.get(pool) ?? {
    ...nothingHeld(),
    head: undefined,
    words: new WeakMap(),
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
  const reachedOf = (id: string): ReadonlySet<string> => new Set(state.tasks.get(id)?.keys())
  /** One request as the engine reads it for one reader, with their live teams and groups (AS-4). */
  const readAs = (reader: Reader, id: string) => {
    const entry = rows.get(id)
    // A request of another form is not there for an agent (AG-1).
    if (entry === undefined || (reader.agent && !coversFlow(reader.agent, entry.flow))) {
      return undefined
    }
    const definition = state.versions.get(boardVersionKey(entry.flow, entry.definitionVersion))
    return definition && asRead(entry, definition, reader, state)
  }
  const index: RequestIndex = {
    get: (id) => rows.get(id),
    all: () => rows.values(),
    numbered: (ordinal) => {
      const number = requestNumber(ordinal)
      for (const entry of rows.values()) if (entry.number === number) return entry
      return undefined
    },
    titleOf: (flow) => titles.get(flow) ?? flow,
    wordsOf: (entry) => {
      const form = titles.get(entry.flow) ?? entry.flow
      const starter = state.names.rows.get(entry.starter ?? '')?.displayName ?? entry.starter ?? ''
      const known = state.words.get(entry)
      if (known?.form === form && known.starter === starter) return known.words
      const definition = state.versions.get(boardVersionKey(entry.flow, entry.definitionVersion))
      const subject =
        definition === undefined
          ? form
          : subjectWords({ definition, form, values: entry.values, nameOf: index.nameOf })
      const words = fold(`${entry.number}\n${starter}\n${subject}`)
      state.words.set(entry, { form, starter, words })
      return words
    },
    labelsOf: (id, step, outcome, parts = []) => {
      const entry = rows.get(id ?? '')
      const definition =
        entry && state.versions.get(boardVersionKey(entry.flow, entry.definitionVersion))
      const found = definition?.steps.find((each) => each.key === step)
      const words = outcome === undefined ? undefined : found?.outcomeLabels?.[outcome]
      return {
        ...(found?.label === undefined ? {} : { stepLabel: found.label }),
        ...(words === undefined ? {} : { outcomeLabel: words }),
        ...(parts.length === 0 ? {} : { partLabel: partNames(found, parts) }),
      }
    },
    people: () => [...state.names.rows].map(([key, person]) => ({ id: key, ...person })),
    nameOf: (principal) => state.names.rows.get(principal)?.displayName,
    mayRead: (reader, id) => {
      const read = readAs(reader, id)
      return read !== undefined && mayRead(reader.id, read.instance, read.context)
    },
    valuesFor: (reader, id) => {
      const read = readAs(reader, id)
      return read === undefined
        ? {}
        : exportedValues(reader.id, read.instance, read.context, reachedOf(id))
    },
    subjectFor: (reader, id) => {
      const flow = rows.get(id)?.flow
      if (flow === undefined) return ''
      const form = titles.get(flow) ?? flow
      const read = readAs(reader, id)
      if (read === undefined) return form
      return subjectOf(reader.id, { ...read, form, reached: reachedOf(id), nameOf: index.nameOf })
    },
    emailAnswersFor: (reader, id) => {
      const read = readAs(reader, id)
      return read === undefined
        ? []
        : emailAnswers(reader.id, { ...read, reached: reachedOf(id), nameOf: index.nameOf })
    },
  }
  return index
}

function asRead(
  entry: RequestEntry,
  definition: FlowDefinition,
  reader: Reader,
  { tasks, acted, stood }: Held
): { readonly instance: Instance; readonly context: StatusContext } {
  const { id, flow, definitionVersion, starter, submitted, values, currentStep } = entry
  const steps = tasks.get(id)
  const open = currentStep === undefined ? undefined : steps?.get(currentStep)
  const stoodIn = stood.get(id)
  const instance: BoardInstance = {
    instanceId: id,
    flow,
    definitionVersion,
    ...(starter === undefined ? {} : { starter }),
    submitted,
    values,
    assignees: [...(steps?.values() ?? [])].flatMap((task) => task.assignees),
    connectorCalls: [],
    ...(currentStep === undefined ? {} : { currentStep }),
    ...(open?.holder === undefined ? {} : { holder: open.holder }),
    ...open?.round,
    ...(stoodIn === undefined ? {} : { stoodIn }),
  }
  return {
    instance: asReadBy(reader, instance, definition),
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
    readPeople(pool, state.names.seq),
    pool.query<{ slug: string; title: string | null }>('select slug, title from flows'),
  ])
  takeInstances(state, await numbered(pool, instances))
  takeTasks(state, tasks)
  takeActed(state, acted)
  takePeople(state, people)
  // A demo that was cleared takes rows away and leaves no newer one (DE-4), and one
  // that started again has other events (ID-7). An append between the two reads
  // looks like the first and costs one full read.
  const [now] = counted.rows
  const another = state.head !== undefined && now?.held !== state.head.operationId
  state.head = now && { seq: Number(now.seq), operationId: now.operation_id }
  if (another || state.requests.rows.size !== (now?.requests ?? 0)) {
    Object.assign(state, nothingHeld())
    takeInstances(state, await numbered(pool, await readInstances(pool, -1)))
    takeTasks(state, await readTasks(pool, -1))
    takeActed(state, await readActed(pool, -1))
    takePeople(state, await readPeople(pool, -1))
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

/** The rows with a number each: a server of the version before may still start requests without one. */
async function numbered(pool: Pool, rows: readonly InstanceRow[]): Promise<readonly InstanceRow[]> {
  const missed = rows.filter(({ number }) => number === null)
  if (missed.length === 0) return rows
  await numberMissedStarts(pool)
  const numbers = await readNumbers(
    pool,
    missed.map(({ id }) => id)
  )
  return rows.map((row) => {
    const number = numbers.get(row.id)?.replace('REQ-', '')
    return number === undefined ? row : { ...row, number: Number(number) }
  })
}

function takeInstances(state: Held, rows: readonly InstanceRow[]): void {
  for (const row of rows) {
    state.requests.rows.set(row.id, {
      id: row.id,
      number: row.number === null ? row.id : `REQ-${row.number}`,
      ordinal: row.number ?? 0,
      flow: row.flow_slug,
      definitionVersion: row.definition_version,
      ...(row.starter === null ? {} : { starter: row.starter }),
      status: row.status,
      submitted: row.submitted,
      ...(row.current_step === null ? {} : { currentStep: row.current_step }),
      ...(row.result === null ? {} : { result: row.result }),
      values: row.values,
    })
    state.requests.seq = Math.max(state.requests.seq, Number(row.seq))
  }
}

type PersonRow = { id: string; display_name: string; email: string | null; seq: string }

async function readPeople(pool: Pool, after: number): Promise<readonly PersonRow[]> {
  const result = await pool.query<PersonRow>(
    'select id, display_name, email, seq from principals where seq > $1',
    [after]
  )
  return result.rows
}

function takePeople(state: Held, rows: readonly PersonRow[]): void {
  for (const row of rows) {
    state.names.rows.set(row.id, {
      displayName: row.display_name,
      ...(row.email === null ? {} : { email: row.email }),
    })
    state.names.seq = Math.max(state.names.seq, Number(row.seq))
  }
}

type TaskRow = {
  instance_id: string
  step: string
  assignees: readonly Assignee[]
  holder: string | null
  round: TaskRound | null
  seq: string
}

async function readTasks(pool: Pool, after: number): Promise<readonly TaskRow[]> {
  const result = await pool.query<TaskRow>(
    `select instance_id, step, assignees, holder, completion as round, seq
     from tasks where seq > $1`,
    [after]
  )
  return result.rows
}

function takeTasks(state: Held, rows: readonly TaskRow[]): void {
  for (const row of rows) {
    const steps = state.tasks.get(row.instance_id) ?? new Map<string, TaskEntry>()
    steps.set(row.step, {
      assignees: row.assignees,
      ...(row.holder === null ? {} : { holder: row.holder }),
      ...(row.round === null ? {} : { round: row.round }),
    })
    state.tasks.set(row.instance_id, steps)
    state.taskSeq = Math.max(state.taskSeq, Number(row.seq))
  }
}

type ActedRow = {
  seq: string
  id: string
  type: string
  actor: string | null
  step: string | null
  part: string | null
  from: string | null
  stands_for: string | null
  undoes: string | null
}

async function readActed(pool: Pool, after: number): Promise<readonly ActedRow[]> {
  const result = await pool.query<ActedRow>(
    `select seq, payload->>'instanceId' as id, type, actor, payload->>'step' as step,
            payload->>'part' as part, payload->>'from' as from,
            payload->>'standsFor' as stands_for, payload->>'eventId' as undoes
     from events where seq > $1 and type = any($2::text[]) order by seq`,
    [after, [...new Set([...ACTED, ...STOOD_IN_TYPES, EVENT_UNDONE])]]
  )
  return result.rows
}

const STOOD_IN: ReadonlySet<string> = new Set(STOOD_IN_TYPES)

function takeActed(state: Held, rows: readonly ActedRow[]): void {
  for (const { seq, id, type, actor, step, part, from, stands_for, undoes } of rows) {
    state.actedSeq = Number(seq)
    const stood = state.stood.get(id) ?? []
    if (type === EVENT_UNDONE) {
      state.stood.set(
        id,
        stood.filter((one) => one.seq !== Number(undoes))
      )
      continue
    }
    const decided = step ?? from
    if (stands_for !== null && actor !== null && decided !== null && STOOD_IN.has(type)) {
      state.stood.set(id, [...stood, { seq: Number(seq), standIn: actor, step: decided }])
    }
    if (!ACTED.has(type)) continue
    const own = state.acted.get(id) ?? []
    own.push({
      seq: Number(seq),
      operationId: '',
      type,
      at: 0,
      ...(actor === null ? {} : { actor }),
      payload: {
        instanceId: id,
        ...(step === null ? {} : { step }),
        ...(part === null ? {} : { part }),
      },
    })
    state.acted.set(id, own)
  }
}

/**
 * The id of the request that a text names for one person: the one of its number,
 * or the text itself (ADR 0026). Numbers follow each other, so anybody can name
 * one that is not theirs. A number therefore leads to its request only for a
 * person who may read it, route it or read the log, and is unknown to anybody
 * else, with the same answer as a number that nobody was given (I8).
 */
export async function requestId(pool: Pool, principal: Principal, text: string): Promise<string> {
  const ordinal = requestOrdinal(text)
  if (ordinal === undefined) return text
  const [requests, log] = await Promise.all([readRequests(pool), readLog(pool)])
  const entry = requests.numbered(ordinal)
  if (entry === undefined) return text
  const reader = readerOf(principal, log, await rightsNow(pool, log, Date.now(), principal.id))
  const known =
    requests.mayRead(reader, entry.id) ||
    (entry.submitted && authorize(reader.grants, 'task.reassign', `flow:${entry.flow}`)) ||
    authorize(reader.grants, 'org.grants', 'org')
  return known ? entry.id : text
}

/**
 * Whether a person has anything to do with a form that exists: a grant is on it,
 * or they read a request of it. Whoever names another one hears what they hear of
 * a form that does not exist (I8).
 */
export async function formsKnownTo(pool: Pool, reader: Reader): Promise<(slug: string) => boolean> {
  const [requests, forms] = await Promise.all([readRequests(pool), listFlowSummaries(pool)])
  return (slug) =>
    forms.some((form) => form.slug === slug) &&
    (narrowGrants(reader.grants, { flows: [slug] }).length > 0 ||
      [...requests.all()].some(
        (entry) => entry.flow === slug && requests.mayRead(reader, entry.id)
      ))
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
 * the route answers that it knows no such request. `whoAsks` is the person
 * behind the headers.
 */
export function mountRequestNumbers(
  app: Hono,
  pool: Pool,
  whoAsks: (headers: Headers) => Promise<Principal | undefined>
): void {
  app.use('/api/v1/*', async (c, next) => {
    const url = new URL(c.req.url)
    const path = INSTANCE_PATH.exec(url.pathname)
    const named = path?.[2]
    const filter = url.searchParams.get('instance')
    const numbers = [named, filter].filter((text) => requestOrdinal(text ?? '') !== undefined)
    if (numbers.length === 0) return next()
    const principal = await whoAsks(c.req.raw.headers)
    // The route says who has to sign in.
    if (principal === undefined) return next()
    let changed = false
    const idOf = async (text: string): Promise<string> => {
      const id = await requestId(pool, principal, text)
      changed ||= id !== text
      return id
    }
    if (path !== null && named !== undefined && requestOrdinal(named) !== undefined) {
      url.pathname = `${path[1]}${encodeURIComponent(await idOf(named))}${path[3]}`
    }
    if (filter !== null) url.searchParams.set('instance', await idOf(filter))
    if (!changed) return next()
    const { method, headers, body, signal } = c.req.raw
    const init = { method, headers, signal, ...(body === null ? {} : { body, duplex: 'half' }) }
    return app.fetch(new Request(url, init), c.env)
  })
}
