// VT-9, I4, I8, I12: how one flow performs over time, and the rows behind it
// as CSV. This module loads what the board loads (board.ts), so the same
// submissions count. The engine authorizes them and does the counting
// (engine/performance.ts); this module adds the names people know (A9).

import type { Pool } from 'pg'
import { authorize, type Grant } from '../engine/authorize.js'
import { type BoardRow, matchesFilter, sortRows } from '../engine/board.js'
import { fieldsOf, type JsonValue } from '../engine/definition.js'
import { type Cell, csvLine, exportedValues, valueCell } from '../engine/export.js'
import { flowPerformance } from '../engine/performance.js'
import { type Stay, staysOf } from '../engine/stays.js'
import {
  asRead,
  type BoardQuery,
  type BoardReader,
  filteredRows,
  nameSource,
  type Readable,
  readable,
  rowOf,
  versionOf,
} from './board.js'
import {
  type BoardVersion,
  readInstanceEvents,
  readInstanceValues,
  readNewestVersion,
} from './db.js'

const DAY_MS = 24 * 3_600_000
const DEFAULT_WEEKS = 12

/** The period and the version that a request asks for. `to` is the end of its last day. */
export type PeriodQuery = {
  readonly from?: number
  readonly to?: number
  readonly version?: number
}

/** Read the period of a request, or the reason it is refused. */
export function readPeriodQuery(
  read: (name: string) => string | undefined
): PeriodQuery | { readonly error: string } {
  const text = (name: string): string | undefined => {
    const value = read(name)?.trim()
    return value === '' ? undefined : value
  }
  const [first, last, wanted] = [text('from'), text('to'), text('version')]
  const from = first === undefined ? undefined : dayOf(first)
  const start = last === undefined ? undefined : dayOf(last)
  if (Number.isNaN(from) || Number.isNaN(start)) {
    return { error: 'from and to are days, as YYYY-MM-DD' }
  }
  const to = start === undefined ? undefined : start + DAY_MS
  if (from !== undefined && to !== undefined && from >= to) {
    return { error: 'the period ends before it starts' }
  }
  const version = wanted === undefined ? undefined : Number(wanted)
  if (version !== undefined && (!Number.isInteger(version) || version < 1)) {
    return { error: 'version is the number of a published version' }
  }
  return {
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    ...(version === undefined ? {} : { version }),
  }
}

/** The start of a day in UTC, or NaN when the text names none, such as 2026-02-30. */
function dayOf(text: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return Number.NaN
  const at = Date.parse(`${text}T00:00:00Z`)
  return Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== text ? Number.NaN : at
}

/** The performance of one flow (VT-9), or undefined when no version of it is published. */
export async function readFlowPerformance(
  pool: Pool,
  reader: BoardReader,
  slug: string,
  query: PeriodQuery
): Promise<
  | {
      readonly grants: readonly Grant[]
      readonly readable: number
      readonly performance: Record<string, unknown>
    }
  | undefined
> {
  const newest = await readNewestVersion(pool, slug)
  if (newest === undefined) return undefined
  const read = await readable(pool, reader, slug)
  const events = await readInstanceEvents(
    pool,
    read.instances.map((instance) => instance.instanceId)
  )
  const versions = new Map<number, number>()
  const submissions = read.instances.flatMap((instance) => {
    const version = versionOf(instance, read.versions)
    const [row] = rowOf(instance, read, events, reader.now)
    if (version === undefined || row === undefined || row.state === 'draft') return []
    versions.set(version.version, (versions.get(version.version) ?? 0) + 1)
    if (query.version !== undefined && query.version !== version.version) return []
    const { definition } = version
    return [{ row, definition, stays: staysOf(definition, events.get(row.id) ?? []) }]
  })
  const to = query.to ?? startOfDay(reader.now) + DAY_MS
  const asked = query.from ?? to - DEFAULT_WEEKS * 7 * DAY_MS
  const first = Math.min(...submissions.map(({ row }) => row.submittedAt ?? Infinity))
  // Weeks before the first submission would say nothing.
  const from = first < to ? Math.max(asked, startOfDay(first)) : Math.min(asked, to - DAY_MS)
  const { people, ...numbers } = flowPerformance(newest.definition, submissions, { from, to })
  const names = nameSource(pool, reader)
  await names.load(people.map((person) => person.id))
  return {
    grants: read.grants,
    readable: read.instances.length,
    performance: {
      slug,
      ...(newest.title === undefined ? {} : { title: newest.title }),
      version: newest.version,
      versions: [...versions]
        .map(([version, count]) => ({ version, submissions: count }))
        .sort((a, b) => b.version - a.version),
      partial: !authorize(read.grants, 'instance.read', `flow:${slug}`),
      ...numbers,
      // By name, so the order says nothing about who carries most.
      people: people
        .map((person) => ({ ...person, displayName: names.of(person.id) }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName) || (a.id < b.id ? -1 : 1)),
    },
  }
}

function startOfDay(at: number): number {
  return Math.floor(at / DAY_MS) * DAY_MS
}

/* ---- The rows behind the numbers, as CSV -------------------------------- */

/** So many submissions are read and written at a time. */
const CHUNK = 500
/** Spreadsheets read a file as UTF-8 when it starts with this mark. */
const BYTE_ORDER_MARK = '\uFEFF'

export type ExportQuery = PeriodQuery &
  Pick<BoardQuery, 'flow' | 'step' | 'state' | 'holder' | 'starter' | 'q'>

/**
 * The submissions of a filter as CSV (VT-9, I8), one row each, newest first.
 * Everything that decides who reads what happens before the first line, so a
 * refusal is an answer of its own. The lines are then read as they are sent.
 */
export async function exportSubmissions(pool: Pool, reader: BoardReader, query: ExportQuery) {
  const { read, rows, names } = await filteredRows(pool, reader, query)
  const instances = new Map(read.instances.map((instance) => [instance.instanceId, instance]))
  const versionOfRow = (row: BoardRow): BoardVersion | undefined => {
    const instance = instances.get(row.id)
    return instance === undefined ? undefined : versionOf(instance, read.versions)
  }
  const chosen = sortRows(
    rows.filter(
      (row) =>
        matchesFilter(row, query.state) &&
        (query.version === undefined || versionOfRow(row)?.version === query.version) &&
        (query.to === undefined || (row.submittedAt ?? 0) < query.to) &&
        (query.from === undefined || (row.doneAt ?? Infinity) >= query.from)
    ),
    'submitted'
  )
  const columns = query.flow === undefined ? undefined : columnsOf(read, chosen, versionOfRow)

  async function* lines(): AsyncGenerator<string> {
    yield BYTE_ORDER_MARK + csvLine(headerOf(columns))
    for (let start = 0; start < chosen.length; start += CHUNK) {
      const part = chosen.slice(start, start + CHUNK)
      const ids = part.map((row) => row.id)
      const [events, values] = await Promise.all([
        readInstanceEvents(pool, ids),
        columns === undefined ? new Map() : readInstanceValues(pool, ids),
      ])
      const details = part.map((row) => {
        const version = versionOfRow(row)
        const log = events.get(row.id) ?? []
        const stays = version === undefined ? [] : staysOf(version.definition, log)
        const held: Readonly<Record<string, JsonValue>> = values.get(row.id) ?? {}
        const instance = instances.get(row.id)
        const shown =
          version === undefined || instance === undefined
            ? {}
            : exportedValues(
                reader.principal.id,
                { ...asRead(instance, read), values: held },
                { flow: row.flow, definition: version.definition, log, grants: read.grants },
                new Set(stays.map((stay) => stay.step))
              )
        return { row, version, stays, shown }
      })
      const people = new Set(columns?.fields.filter((field) => field.person).map(({ key }) => key))
      await names.load(
        details.flatMap(({ row, shown }) => [
          row.starter ?? '',
          row.holder ?? '',
          ...[...people].map((key) => (typeof shown[key] === 'string' ? shown[key] : '')),
        ])
      )
      const name = (id: string | undefined): string => (id === undefined ? '' : names.of(id))
      yield details
        .map(({ row, version, stays, shown }) =>
          csvLine([
            ...commonCells(row, version, stays, name),
            ...(columns?.steps.flatMap((key) => stepCells(stays, key)) ?? []),
            ...(columns?.fields.map(({ key, person }) => {
              const value = shown[key]
              return person && typeof value === 'string' ? name(value) : valueCell(value)
            }) ?? []),
          ])
        )
        .join('')
    }
  }
  return { grants: read.grants, readable: read.instances.length, lines: lines() }
}

type Columns = {
  readonly steps: readonly string[]
  readonly fields: readonly { readonly key: string; readonly person: boolean }[]
}

/** The steps and the fields of every version that the rows run on, the newest version first. */
function columnsOf(
  read: Readable,
  rows: readonly BoardRow[],
  versionOfRow: (row: BoardRow) => BoardVersion | undefined
): Columns {
  const used = new Set(rows.map(versionOfRow))
  const versions = [...read.versions.values()]
    .filter((version) => used.has(version))
    .sort((a, b) => b.version - a.version)
  const steps = new Set<string>()
  const fields = new Map<string, boolean>()
  for (const { definition } of versions) {
    // The time in the request form is the starter's own draft (VT-4).
    for (const step of definition.steps.slice(1)) steps.add(step.key)
    for (const field of definition.steps.flatMap(fieldsOf)) {
      if (field.control === 'static' || fields.has(field.key)) continue
      fields.set(field.key, field.control === 'user')
    }
  }
  return {
    steps: [...steps],
    fields: [...fields].map(([key, person]) => ({ key, person })),
  }
}

const COMMON = [
  'number',
  'id',
  'form',
  'version',
  'starter',
  'starter_id',
  'state',
  'sent_at',
  'ended_at',
  'hours',
  'current_step',
  'holder',
  'due_at',
  'send_backs',
]
const STEP = ['passes', 'entered_at', 'left_at', 'waiting_hours', 'working_hours', 'outcome']

function headerOf(columns: Columns | undefined): readonly string[] {
  return [
    ...COMMON,
    ...(columns?.steps.flatMap((key) => STEP.map((name) => `${key}.${name}`)) ?? []),
    ...(columns?.fields.map(({ key }) => `values.${key}`) ?? []),
  ]
}

function commonCells(
  row: BoardRow,
  version: BoardVersion | undefined,
  stays: readonly Stay[],
  name: (id: string | undefined) => string
): readonly Cell[] {
  const open = matchesFilter(row, 'waiting')
  return [
    // As it is printed. A bare 71E234 would turn into a power of ten in a spreadsheet.
    `No. ${row.number}`,
    row.id,
    row.flow,
    version?.version,
    name(row.starter),
    row.starter,
    row.state,
    time(row.submittedAt),
    time(row.doneAt),
    row.doneAt === undefined || row.submittedAt === undefined
      ? undefined
      : hours(row.doneAt - row.submittedAt),
    open ? row.currentStep : undefined,
    name(row.holder),
    time(row.dueAt),
    stays.filter((stay) => stay.end === 'sent-back').length,
  ]
}

/** One step of one submission: its first entry, its last leave, and the sum of its finished passes. */
function stepCells(stays: readonly Stay[], key: string): readonly Cell[] {
  const here = stays.filter((stay) => stay.step === key)
  const [first] = here
  const left = here.filter((stay) => stay.to !== undefined)
  const last = left[left.length - 1]
  if (first === undefined) return STEP.map(() => undefined)
  const sum = (part: 'waitingMs' | 'workingMs'): Cell =>
    last === undefined ? undefined : hours(left.reduce((total, stay) => total + stay[part], 0))
  return [
    left.filter((stay) => stay.end !== 'closed').length,
    time(first.from),
    here[here.length - 1] === last ? time(last?.to) : undefined,
    sum('waitingMs'),
    sum('workingMs'),
    last?.choices.join('; '),
  ]
}

function time(at: number | undefined): Cell {
  return at === undefined ? undefined : new Date(at).toISOString()
}

function hours(ms: number): number {
  return Math.round((ms / 3_600_000) * 100) / 100
}
