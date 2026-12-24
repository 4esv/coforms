// SE-1, SE-2, VT-8, I4, I8, I14: what became of every email, across the
// requests. An administrator reads all of it, and the owner of a form reads the
// email of that form. A row names the message, its reader and its request, and
// never what the message or the request says.

import type { Hono } from 'hono'
import type { Pool } from 'pg'
import { authorize, type Grant } from '../engine/authorize.js'
import { createOperation } from '../engine/operation.js'
import { appendOperation, listFlowSummaries, readLog, requeueMail } from './db.js'
import type { Door } from './door.js'
import { newOperationId } from './ids.js'
import { grantsFor } from './intents.js'
import { MAIL_LABELS } from './mail.js'
import { requestId } from './requests.js'

const STATUSES = ['queued', 'sent', 'failed', 'suppressed'] as const
type Status = (typeof STATUSES)[number]

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200
const DAY_MS = 24 * 3_600_000

/** What a message needs so that the caller may know of it: its form, and who asked. */
type Scope = {
  readonly flows: readonly string[] | null
  /** The forms whose requests the caller reads whole, so also what the people who decide write (VT-8). */
  readonly inside: readonly string[]
  readonly person: string
}

type Filters = {
  readonly status?: Status
  readonly template?: string
  readonly flow?: string
  readonly request?: string
  readonly q?: string
  readonly from?: number
  readonly to?: number
  readonly before?: readonly [number, string]
  readonly limit: number
}

export function mountDelivery(app: Hono, door: Door): void {
  const { pool } = door

  const scopeOf = async (person: string, grants: readonly Grant[]): Promise<Scope | undefined> => {
    const slugs = (await listFlowSummaries(pool)).map(({ slug }) => slug)
    const holding = (scope: string) =>
      slugs.filter((slug) => authorize(grants, scope, `flow:${slug}`))
    const inside = holding('instance.read')
    if (authorize(grants, 'org.grants', 'org')) return { flows: null, inside, person }
    const flows = holding('task.reassign')
    return flows.length === 0 ? undefined : { flows, inside, person }
  }
  const refusal = {
    error: 'the delivery of email requires org.grants on org, or task.reassign on a form',
  }

  app.get('/api/v1/admin/mail', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    const { principal } = entered.caller
    const scope = await scopeOf(principal.id, grantsFor(await readLog(pool), principal))
    if (scope === undefined) return c.json(refusal, 403)
    const filters = readFilters((name) => c.req.query(name))
    if (typeof filters === 'string') return c.json({ error: filters }, 400)
    const request =
      filters.request === undefined ? undefined : await requestId(pool, principal, filters.request)
    return c.json(
      await readDelivery(pool, scope, {
        ...filters,
        ...(request === undefined ? {} : { request }),
      })
    )
  })

  app.post('/api/v1/admin/mail/:mailId/resend', async (c) => {
    const entered = await door.enter(c, 'change')
    if ('refusal' in entered) return entered.refusal
    const { principal } = entered.caller
    const scope = await scopeOf(principal.id, grantsFor(await readLog(pool), principal))
    if (scope === undefined) return c.json(refusal, 403)
    const mailId = c.req.param('mailId')
    const found = await pool.query<{
      instance_id: string
      status: string
      audience: string | null
    }>(
      `select o.instance_id, o.status, o.payload->>'audience' as audience
       ${FROM} where o.id = $4 and o.instance_id is not null and ${VISIBLE}`,
      [scope.flows, scope.person, scope.inside, mailId]
    )
    const [row] = found.rows
    // A message that the caller may not know of is not there (I8).
    if (row === undefined) return c.json({ error: 'there is no such message' }, 404)
    if (row.status === 'queued' || row.status === 'sending') {
      return c.json({ error: 'the message is on its way already' }, 409)
    }
    const queued = await requeueMail(pool, row.instance_id, mailId)
    if (queued === undefined) return c.json({ error: 'there is no such message' }, 404)
    await appendOperation(
      pool,
      createOperation(
        'mail.resent@1',
        {
          instanceId: row.instance_id,
          mailId,
          effect: queued.effect,
          ...(row.audience === 'deciders' ? { audience: 'deciders' } : {}),
        },
        { clock: () => Date.now(), ids: () => newOperationId() },
        principal.id
      )
    )
    return c.json(queued)
  })
}

const FROM = `from outbox o
  left join principals p on p.id = coalesce(o.payload->>'target', o.payload->>'to')
  left join instances i on i.id = o.instance_id
  left join request_numbers n on n.instance_id = o.instance_id
  left join flows f on f.slug = o.flow_slug`

/**
 * Which messages the caller may know of: an email, of a form that is theirs to
 * see, and no sign that the people who decide wrote to each other (VT-8), unless
 * the caller reads the requests of the form and did not make this one.
 */
const VISIBLE = `o.effect not like 'connector:%'
  and ($1::text[] is null or o.flow_slug = any($1::text[]))
  and (o.payload->>'audience' is distinct from 'deciders'
    or (o.flow_slug = any($3::text[]) and i.starter is distinct from $2))`

async function readDelivery(pool: Pool, scope: Scope, filters: Filters) {
  const values: unknown[] = [scope.flows, scope.person, scope.inside]
  const where = [VISIBLE]
  const add = (condition: (place: string) => string, value: unknown): void => {
    values.push(value)
    where.push(condition(`$${values.length}`))
  }
  if (filters.template !== undefined) add((at) => `o.effect = ${at}`, filters.template)
  if (filters.flow !== undefined) add((at) => `o.flow_slug = ${at}`, filters.flow)
  if (filters.request !== undefined) add((at) => `o.instance_id = ${at}`, filters.request)
  if (filters.from !== undefined) add((at) => `o.created_at >= ${at}`, filters.from)
  if (filters.to !== undefined) add((at) => `o.created_at < ${at}`, filters.to)
  if (filters.q !== undefined) {
    add(
      (at) =>
        `strpos(lower(concat_ws(' ', p.display_name, p.email, 'REQ-' || n.number, o.last_error)), lower(${at})) > 0`,
      filters.q
    )
  }
  const counted = await pool.query<{ status: Status; count: number }>(
    `select case o.status when 'sending' then 'queued' else o.status end as status,
            count(*)::int as count
     ${FROM} where ${where.join(' and ')} group by 1`,
    values
  )
  if (filters.status !== undefined) {
    add(
      (at) => `(case o.status when 'sending' then 'queued' else o.status end) = ${at}`,
      filters.status
    )
  }
  if (filters.before !== undefined) {
    const [at, id] = filters.before
    values.push(at, id)
    where.push(`(o.created_at, o.id) < ($${values.length - 1}, $${values.length})`)
  }
  values.push(filters.limit + 1)
  const found = await pool.query<{
    id: string
    effect: string
    status: string
    attempts: number
    last_error: string | null
    created_at: string
    sent_at: string | null
    step: string | null
    person: string | null
    display_name: string | null
    email: string | null
    instance_id: string | null
    number: number | null
    flow_slug: string | null
    title: string | null
  }>(
    `select o.id, o.effect, o.status, o.attempts, o.last_error, o.created_at, o.sent_at,
            o.payload->>'step' as step, coalesce(o.payload->>'target', o.payload->>'to') as person,
            p.display_name, p.email, o.instance_id, n.number, o.flow_slug, f.title
     ${FROM} where ${where.join(' and ')}
     order by o.created_at desc, o.id desc limit $${values.length}`,
    values
  )
  const rows = found.rows.slice(0, filters.limit)
  const last = rows[rows.length - 1]
  const counts = Object.fromEntries(STATUSES.map((status) => [status, 0]))
  for (const { status, count } of counted.rows) counts[status] = count
  return {
    items: rows.map((row) => {
      const waits = row.status === 'queued' || row.status === 'sending'
      return {
        id: row.id,
        template: row.effect,
        label: MAIL_LABELS.get(row.effect) ?? row.effect,
        status: waits ? 'queued' : row.status,
        ...(row.person === null
          ? {}
          : {
              to: {
                id: row.person,
                displayName: row.display_name || row.person,
                ...(row.email === null ? {} : { email: row.email }),
              },
            }),
        ...(row.instance_id === null
          ? {}
          : {
              request: {
                id: row.instance_id,
                number: row.number === null ? row.instance_id : `REQ-${row.number}`,
                flowSlug: row.flow_slug ?? '',
                flowTitle: row.title ?? row.flow_slug ?? '',
              },
            }),
        ...(row.step === null ? {} : { step: row.step }),
        createdAt: Number(row.created_at),
        ...(row.sent_at === null ? {} : { sentAt: Number(row.sent_at) }),
        attempts: row.attempts,
        ...(row.last_error === null ? {} : { lastError: row.last_error }),
        canResend: !waits && row.instance_id !== null,
      }
    }),
    counts,
    ...(found.rows.length > rows.length && last !== undefined
      ? { nextBefore: `${last.created_at}:${last.id}` }
      : {}),
  }
}

function readFilters(read: (name: string) => string | undefined): Filters | string {
  const text = (name: string): string | undefined => read(name)?.trim() || undefined
  const status = text('status')
  if (status !== undefined && !STATUSES.includes(status as Status)) {
    return `status is one of ${STATUSES.join(', ')}`
  }
  const limit = Number(text('limit') ?? DEFAULT_LIMIT)
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return `limit is a whole number from 1 to ${MAX_LIMIT}`
  }
  const q = text('q')
  if (q !== undefined && q.length > 200) return 'q has at most 200 characters'
  const day = (name: string): number | undefined => {
    const value = text(name)
    if (value === undefined) return undefined
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : Number.NaN
  }
  const [from, last] = [day('from'), day('to')]
  if (Number.isNaN(from) || Number.isNaN(last)) return 'from and to are days, as YYYY-MM-DD'
  const position = /^(\d{1,15}):(.+)$/.exec(text('before') ?? '')
  if (text('before') !== undefined && position === null) {
    return 'before is the nextBefore of the page in front'
  }
  const [template, flow, request] = [text('template'), text('flow'), text('request')]
  return {
    ...(status === undefined ? {} : { status: status as Status }),
    ...(template === undefined ? {} : { template }),
    ...(flow === undefined ? {} : { flow }),
    ...(request === undefined ? {} : { request }),
    ...(q === undefined ? {} : { q }),
    ...(from === undefined ? {} : { from }),
    // The last day counts to its end.
    ...(last === undefined ? {} : { to: last + DAY_MS }),
    ...(position === null ? {} : { before: [Number(position[1]), position[2] ?? ''] as const }),
    limit,
  }
}
