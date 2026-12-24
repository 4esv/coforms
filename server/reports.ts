// VT-9, VT-4, I8, I12: the work of every form in one read, and as CSV. The
// submissions are the ones that the caller may read, as on the board; the
// engine counts them (engine/overview.ts), and this module adds the names.

import type { Hono } from 'hono'
import type { Pool } from 'pg'
import { authorize } from '../engine/authorize.js'
import { type Cell, csvLine } from '../engine/export.js'
import { type Figures, overviewOf, periodBefore } from '../engine/overview.js'
import type { Period, Times } from '../engine/performance.js'
import { staysOf } from '../engine/stays.js'
import { type BoardReader, nameSource, readable, rowOf, versionOf } from './board.js'
import { readInstanceEvents } from './db.js'
import type { Door } from './door.js'
import { type PeriodQuery, readPeriodQuery } from './performance.js'
import { readRequests } from './requests.js'

const DAY_MS = 24 * 3_600_000
const DEFAULT_DAYS = 90
const MAX_DAYS = 3 * 366
const HOUR_MS = 3_600_000

export function mountReports(app: Hono, door: Door): void {
  const { pool } = door
  for (const path of ['/api/v1/reports/overview', '/api/v1/reports/overview.csv']) {
    app.get(path, async (c) => {
      const entered = await door.enter(c)
      if ('refusal' in entered) return entered.refusal
      const query = readPeriodQuery((name) => (name === 'version' ? undefined : c.req.query(name)))
      if ('error' in query) return c.json({ error: query.error }, 400)
      const flows = (c.req.query('flow') ?? '').split(',').flatMap((slug) => slug.trim() || [])
      const reader = door.reader(entered.caller.principal)
      const period = periodOf(query, reader.now)
      if (period.to - period.from > MAX_DAYS * DAY_MS) {
        return c.json({ error: 'a report covers at most three years' }, 400)
      }
      const against = readPeriodQuery((name) =>
        name === 'from' || name === 'to'
          ? c.req.query(name === 'from' ? 'previousFrom' : 'previousTo')
          : undefined
      )
      if ('error' in against) return c.json({ error: against.error }, 400)
      const { from, to } = against
      if ((from === undefined) !== (to === undefined)) {
        return c.json({ error: 'the period to compare with has a first and a last day' }, 400)
      }
      const previous = from !== undefined && to !== undefined ? { from, to } : periodBefore(period)
      const report = await readReport(pool, reader, period, previous, new Set(flows))
      if (!path.endsWith('.csv')) return c.json(report)
      return c.body(formsCsv(report), 200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="overview.csv"',
      })
    })
  }
}

function periodOf(query: PeriodQuery, now: number): { readonly from: number; readonly to: number } {
  const to = query.to ?? Math.floor(now / DAY_MS) * DAY_MS + DAY_MS
  return { from: query.from ?? to - DEFAULT_DAYS * DAY_MS, to }
}

async function readReport(
  pool: Pool,
  reader: BoardReader,
  period: Period,
  previous: Period,
  flows: ReadonlySet<string>
) {
  const read = await readable(pool, reader)
  const wanted = read.instances.filter(
    ({ flow, submittedAt }) => submittedAt !== undefined && (flows.size === 0 || flows.has(flow))
  )
  const events = await readInstanceEvents(
    pool,
    wanted.map((instance) => instance.instanceId)
  )
  const { forms, steps, people, ...numbers } = overviewOf(
    wanted.flatMap((instance) => {
      const definition = versionOf(instance, read.versions)?.definition
      const [row] = rowOf(instance, read, events, reader.now)
      const log = events.get(instance.instanceId) ?? []
      return definition === undefined || row === undefined
        ? []
        : [{ row, definition, log, stays: staysOf(definition, log) }]
    }),
    period,
    previous
  )
  const { titleOf } = await readRequests(pool)
  const names = nameSource(pool, reader)
  await names.load(people.map((person) => person.id))
  return {
    ...period,
    previous,
    ...numbers,
    forms: forms
      .map(({ flow, ...figures }) => ({
        slug: flow,
        title: titleOf(flow),
        // A person who reads only their own part of a form sees the numbers of that part.
        partial: !authorize(read.grants, 'instance.read', `flow:${flow}`),
        ...figures,
      }))
      .sort((a, b) => a.title.localeCompare(b.title)),
    steps: steps.map(({ flow, ...step }) => ({
      flowSlug: flow,
      flowTitle: titleOf(flow),
      ...step,
    })),
    people: people
      .map(({ id, ...count }) => ({ principal: { id, displayName: names.of(id) }, ...count }))
      .sort((a, b) => a.principal.displayName.localeCompare(b.principal.displayName)),
  }
}

const HEADER = [
  'form',
  'title',
  'partial',
  'submitted',
  'completed',
  'rejected',
  'closed',
  'returned',
  'median_hours',
  'slowest_tenth_hours',
  'passes_with_deadline',
  'late_passes',
  'open',
  'overdue',
]

function formsCsv({ forms, totals }: Awaited<ReturnType<typeof readReport>>): string {
  const line = (
    slug: string,
    title: string,
    partial: Cell,
    figures: Figures & { readonly open: number; readonly overdue: number }
  ): string =>
    csvLine([
      slug,
      title,
      partial,
      figures.submitted,
      figures.completed,
      figures.rejected,
      figures.closed,
      figures.returned,
      hours(figures.time, 'medianMs'),
      hours(figures.time, 'slowestTenthMs'),
      figures.deadlines.passes,
      figures.deadlines.late,
      figures.open,
      figures.overdue,
    ])
  return [
    `\uFEFF${csvLine(HEADER)}`,
    ...forms.map((form) => line(form.slug, form.title, form.partial, form)),
    // The typical time of all forms comes from all requests, so it is no sum of the lines above.
    line('', 'All forms', undefined, totals),
  ].join('')
}

function hours(time: Times, part: 'medianMs' | 'slowestTenthMs'): Cell {
  const ms = time[part]
  return ms === undefined ? undefined : Math.round((ms / HOUR_MS) * 100) / 100
}
