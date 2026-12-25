// Issue #315, S19, AG-1 to AG-5, ID-5, I4, I8, I14, ADR 0035: the keys of agents,
// over HTTP. A person makes one and ends it, and an administrator ends any of
// them. A request with a key passes the gate below before a route reads it: the
// table in engine/agents.ts says what the key may do, and what the table does
// not name is refused.
//
// The log holds the agents and never a key. `agent_keys` holds the hash of the
// secret, and when the key was last used.

import { createHash, timingSafeEqual } from 'node:crypto'
import type { Context, Hono } from 'hono'
import type { Pool } from 'pg'
import {
  type Agent,
  type AgentRefusal,
  actingAgent,
  activeAgent,
  agentRoute,
  agentState,
  agentsOf,
  coversFlow,
  endAgent,
  flowRefusal,
  makeAgent,
  narrowGrants,
  needRefusal,
} from '../engine/agents.js'
import { authorize } from '../engine/authorize.js'
import { deprovisionedOf } from '../engine/membership.js'
import type { Log, OperationDeps } from '../engine/operation.js'
import type { PreparedUse } from '../engine/prepare.js'
import { TASK_PREPARED } from '../engine/prepare.js'
import { auditPage, readAuditQuery } from './admin.js'
import type { Config } from './config.js'
import {
  appendOperation,
  basisOf,
  listFlowSummaries,
  type Principal,
  principalById,
  readDisplayNames,
  readLog,
  StaleBasis,
} from './db.js'
import type { Door } from './door.js'
import { newOperationId, newStateId } from './ids.js'
import { grantsFor } from './intents.js'
import { createLimiter, tooMany } from './limits.js'
import { readerOf } from './reader.js'
import { readRequests } from './requests.js'
import { rightsNow } from './standing.js'

const KEY = /^cfa_([0-9a-f-]{36})_([0-9a-f]{64})$/
const DAY_MS = 24 * 3_600_000

/** The time of a use is kept to this, so that a busy agent does not write a row for each read. */
const USED_MS = 60_000

/** How often a key is made again on a log where the rights moved meanwhile. */
const MAX_ATTEMPTS = 25

const deps: OperationDeps = { clock: () => Date.now(), ids: () => newOperationId() }

/* ---- The key ---------------------------------------------------------------- */

/** Whether a bearer token says that it is the key of an agent. */
export function isAgentKey(token: string): boolean {
  return token.startsWith('cfa_')
}

const hashOf = (secret: string): Buffer => createHash('sha256').update(secret).digest()

/** The person that a key acts for, with their agent; undefined when the key does not work now (AG-1). */
export async function principalOfKey(
  pool: Pool,
  config: Config,
  token: string
): Promise<Principal | undefined> {
  const [, id, secret] = KEY.exec(token) ?? []
  if (!config.agents.enabled || id === undefined || secret === undefined) return undefined
  const now = Date.now()
  const [held, log] = await Promise.all([
    pool.query<{ secret_hash: string; last_used_at: string | null }>(
      'select secret_hash, last_used_at from agent_keys where agent = $1',
      [id]
    ),
    readLog(pool),
  ])
  const [row] = held.rows
  if (row === undefined) return undefined
  const stored = Buffer.from(row.secret_hash, 'hex')
  const given = hashOf(secret)
  if (stored.length !== given.length || !timingSafeEqual(stored, given)) return undefined
  // The log says whether the agent still stands, so an end counts at the next request.
  const agent = activeAgent(log, id, now)
  const person = agent === undefined ? undefined : await principalById(pool, agent.person)
  if (agent === undefined || person === undefined) return undefined
  if (Number(row.last_used_at ?? 0) + USED_MS <= now) {
    await pool.query('update agent_keys set last_used_at = $2 where agent = $1', [id, now])
  }
  return { ...person, agent: actingAgent(agent) }
}

/* ---- The gate ---------------------------------------------------------------- */

const refuse = (c: Context, { error, code, may, status }: AgentRefusal): Response =>
  c.json({ error, code, may }, status)

/** A part of a path in clear; one that nobody can read stays as it is and names nothing. */
function decoded(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/**
 * Hold every request with a key against the table (AG-1, AG-3) before a route
 * reads it. A route that nobody classified is refused. The gate also keeps the
 * key to its forms: a request of another form answers as one that does not exist (I8).
 */
export function mountAgentGate(app: Hono, pool: Pool, config: Config): void {
  const limiter = createLimiter(config.agents.writes, 0)
  app.use('/api/v1/*', async (c, next) => {
    const [scheme, token = ''] = (c.req.header('authorization') ?? '').split(/\s+/)
    if (scheme?.toLowerCase() !== 'bearer' || !isAgentKey(token)) return next()
    const agent = (await principalOfKey(pool, config, token))?.agent
    if (agent === undefined) {
      return config.agents.enabled
        ? c.json(
            { error: 'this key does not work: it is unknown, it ended or its date passed' },
            401
          )
        : c.json({ error: 'agents are off on this server', code: 'agents-off' }, 401)
    }
    const route = agentRoute(c.req.method, new URL(c.req.url).pathname)
    const refusal = needRefusal(agent, route?.needs)
    if (refusal !== undefined) return refuse(c, refusal)
    const { slug, instanceId } = route?.params ?? {}
    if (route?.within === 'flow' && slug !== undefined) {
      const other = flowRefusal(agent, decoded(slug))
      if (other !== undefined) return refuse(c, other)
    }
    if (route?.within === 'instance' && instanceId !== undefined) {
      const flow = (await readRequests(pool)).get(decoded(instanceId))?.flow
      if (flow === undefined || !coversFlow(agent, flow)) {
        return c.json({ error: 'the log holds no such instance' }, 404)
      }
    }
    if (!['GET', 'HEAD'].includes(c.req.method)) {
      const seconds = limiter.take(agent.id)
      if (seconds > 0) return tooMany(c, seconds, 'changes with this key')
    }
    return next()
  })
}

/* ---- What a read says of an agent --------------------------------------------- */

const preparers = new WeakMap<Log, ReadonlyMap<string, string>>()

/** Which agent prepared each prepared decision of a log, by the id of the operation. */
function preparersOf(log: Log): ReadonlyMap<string, string> {
  const known =
    preparers.get(log) ??
    new Map(
      log.flatMap((event) =>
        event.type === TASK_PREPARED && event.via !== undefined
          ? [[event.operationId, event.via] as const]
          : []
      )
    )
  preparers.set(log, known)
  return known
}

export type AgentRef = { readonly id: string; readonly name: string }

/** An agent as every read names it (AG-2). */
export function agentRef(log: Log, id: string | undefined): AgentRef | undefined {
  return id === undefined ? undefined : { id, name: agentsOf(log).get(id)?.name ?? id }
}

/** The agent of an entry in the place of its id, and who prepared the decision that it answers (AG-4). */
export function withAgents<T extends { readonly via?: string; readonly prepared?: PreparedUse }>(
  log: Log,
  { via, prepared, ...entry }: T
) {
  const agent = agentRef(log, via)
  const by = prepared && agentRef(log, preparersOf(log).get(prepared.id))
  return {
    ...entry,
    ...(agent === undefined ? {} : { agent }),
    ...(prepared === undefined
      ? {}
      : { prepared: { ...prepared, ...(by === undefined ? {} : { agent: by }) } }),
  }
}

/* ---- The routes ------------------------------------------------------------------ */

export function mountAgents(app: Hono, door: Door): void {
  const { pool, config } = door

  /** The agents as the API answers them, the newest first. */
  const shown = async (agents: readonly Agent[]) => {
    const now = Date.now()
    const used = await pool.query<{ agent: string; last_used_at: string | null }>(
      'select agent, last_used_at from agent_keys where agent = any($1::text[])',
      [agents.map(({ id }) => id)]
    )
    const usedAt = new Map(used.rows.map((row) => [row.agent, row.last_used_at]))
    const people = agents.flatMap(({ person, endedBy }) => [person, ...(endedBy ? [endedBy] : [])])
    const names = await readDisplayNames(pool, [...new Set(people)])
    const ref = (id: string) => ({ id, displayName: names.get(id) ?? id })
    return [...agents]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(({ person, endedBy, ...agent }) => {
        const lastUsedAt = usedAt.get(agent.id) ?? undefined
        return {
          ...agent,
          person: ref(person),
          state: agentState({ ...agent, person }, now),
          ...(lastUsedAt === undefined ? {} : { lastUsedAt: Number(lastUsedAt) }),
          // The directory is nobody that a page could name.
          ...(endedBy === undefined || endedBy.startsWith('system:')
            ? {}
            : { endedBy: ref(endedBy) }),
        }
      })
  }
  const listOf = async (agents: readonly Agent[]) => ({
    enabled: config.agents.enabled,
    longestDays: config.agents.maxDays,
    agents: await shown(agents),
  })
  const mine = async (person: string): Promise<readonly Agent[]> =>
    [...agentsOf(await readLog(pool)).values()].filter((agent) => agent.person === person)
  const end = async (c: Context, agent: Agent | undefined, actor: string): Promise<Response> => {
    if (agent === undefined) return c.json({ error: 'there is no such agent' }, 404)
    if (agent.endedAt === undefined) await appendOperation(pool, endAgent(agent, actor, deps))
    // The hash of a key that never works again is of no use to anybody.
    await pool.query("update agent_keys set secret_hash = '' where agent = $1", [agent.id])
    return c.body(null, 204)
  }

  app.get('/api/v1/me/agents', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    return c.json(await listOf(await mine(entered.caller.principal.id)))
  })

  app.post('/api/v1/me/agents', async (c) => {
    const entered = await door.enter(c, 'change')
    if ('refusal' in entered) return entered.refusal
    if (!config.agents.enabled) {
      return c.json({ error: 'agents are off on this server', code: 'agents-off' }, 409)
    }
    const { principal } = entered.caller
    const { name, may, flows, expiresAt } = (await door.body(c)) ?? {}
    const [id, secret] = [newOperationId(), newStateId()]
    for (let attempt = 1; ; attempt += 1) {
      const [log, requests, forms] = await Promise.all([
        readLog(pool),
        readRequests(pool),
        listFlowSummaries(pool),
      ])
      // Somebody deactivated the person while this request ran (AG-5).
      if (deprovisionedOf(log).has(principal.id)) {
        return c.json({ error: 'there is no session; sign in first' }, 401)
      }
      const reader = readerOf(principal, log, await rightsNow(pool, log, Date.now(), principal.id))
      const result = makeAgent(
        log,
        id,
        principal.id,
        { name, may, flows, expiresAt },
        {
          now: Date.now(),
          longestMs: config.agents.maxDays * DAY_MS,
          // A form of the person: a grant is on it, or they read a request of it.
          hasFlow: (slug) =>
            authorize(reader.grants, 'flow.build', `flow:${slug}`) ||
            (forms.some((form) => form.slug === slug) &&
              (narrowGrants(reader.grants, { flows: [slug] }).length > 0 ||
                [...requests.all()].some(
                  (entry) => entry.flow === slug && requests.mayRead(reader, entry.id)
                ))),
        },
        deps
      )
      if (!result.accepted) {
        const { reason, code, status } = result
        return c.json({ error: reason, ...(code === undefined ? {} : { code }) }, status)
      }
      // The hash comes first: an agent on the log always has a key that works.
      await pool.query(
        'insert into agent_keys (agent, secret_hash) values ($1, $2) on conflict do nothing',
        [id, hashOf(secret).toString('hex')]
      )
      try {
        // Nobody gave the name to another agent or deactivated the person since (I5, I8).
        await appendOperation(pool, result.operation, basisOf(log, []))
        break
      } catch (error) {
        if (!(error instanceof StaleBasis) || attempt === MAX_ATTEMPTS) throw error
      }
    }
    const made = agentsOf(await readLog(pool)).get(id)
    if (made === undefined) throw new Error('the new agent is missing from the log (I4)')
    const [agent] = await shown([made])
    c.header('cache-control', 'no-store')
    return c.json({ agent, key: `cfa_${id}_${secret}` }, 201)
  })

  app.delete('/api/v1/me/agents/:id', async (c) => {
    const entered = await door.enter(c, 'change')
    if ('refusal' in entered) return entered.refusal
    const { id } = entered.caller.principal
    return end(
      c,
      (await mine(id)).find((agent) => agent.id === c.req.param('id')),
      id
    )
  })

  app.get('/api/v1/me/agents/:id/activity', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    const { principal } = entered.caller
    const agent = (await mine(principal.id)).find((one) => one.id === c.req.param('id'))
    if (agent === undefined) return c.json({ error: 'there is no such agent' }, 404)
    const query = readAuditQuery((name) =>
      name === 'agent'
        ? agent.id
        : ['before', 'limit'].includes(name)
          ? c.req.query(name)
          : undefined
    )
    if ('error' in query) return c.json(query, 400)
    const log = await readLog(pool)
    const reader = readerOf(principal, log, await rightsNow(pool, log, Date.now(), principal.id))
    return c.json(auditPage(log, reader, await readRequests(pool), query))
  })

  /** An administrator, or the answer to anybody else (I8). */
  const administrator = async (c: Context, use: 'read' | 'change') => {
    const entered = await door.enter(c, use)
    if ('refusal' in entered) return entered
    const { principal } = entered.caller
    const grants = grantsFor(await readLog(pool), principal)
    if (authorize(grants, 'org.grants', 'org')) return { principal }
    const error = 'the agents of everybody are for a holder of org.grants on org'
    return { refusal: c.json({ error }, 403) }
  }

  app.get('/api/v1/admin/agents', async (c) => {
    const entered = await administrator(c, 'read')
    if ('refusal' in entered) return entered.refusal
    return c.json(await listOf([...agentsOf(await readLog(pool)).values()]))
  })

  app.delete('/api/v1/admin/agents/:id', async (c) => {
    const entered = await administrator(c, 'change')
    if ('refusal' in entered) return entered.refusal
    return end(c, agentsOf(await readLog(pool)).get(c.req.param('id')), entered.principal.id)
  })
}
