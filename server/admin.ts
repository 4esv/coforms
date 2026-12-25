// AC-6, AC-3, I4, I8, I14, ADR 0030: what an administrator reads about access and
// changes: the roles with their holders, and the audit log with a CSV export.
// Both are reads of the log and need `org.grants` on the organization.

import type { Context, Hono } from 'hono'
import {
  AUDIT_KINDS,
  type AuditDetail,
  type AuditKind,
  auditAction,
  auditDetails,
  auditKind,
} from '../engine/audit.js'
import { authorize } from '../engine/authorize.js'
import { csvLine } from '../engine/export.js'
import { grantsOf } from '../engine/grants.js'
import type { Event, Log } from '../engine/operation.js'
import { partsIn } from '../engine/parts.js'
import { isPreparation, type PreparedUse } from '../engine/prepare.js'
import { teamsOf } from '../engine/teams.js'
import { type TimelineEntry, timelineFor } from '../engine/timeline.js'
import { type AgentRef, agentRef, withAgents } from './agents.js'
import { readLog } from './db.js'
import { listDirectoryGroups } from './directory.js'
import type { Door } from './door.js'
import { eventsFor, type Reader, readerOf } from './reader.js'
import { type RequestIndex, readRequests } from './requests.js'
import { rolesOf } from './roles.js'
import { rightsNow } from './standing.js'

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200
const DAY_MS = 24 * 3_600_000

export function mountAdmin(app: Hono, door: Door): void {
  const { pool, config } = door

  /** An administrator with the log and their grants, or the answer to anybody else (I8). */
  const administrator = async (
    c: Context
  ): Promise<{ readonly refusal: Response } | { readonly reader: Reader; readonly log: Log }> => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered
    const log = await readLog(pool)
    const { principal } = entered.caller
    const standing = await rightsNow(pool, log, Date.now(), principal.id)
    const reader = readerOf(principal, log, standing)
    if (authorize(reader.grants, 'org.grants', 'org')) return { reader, log }
    return { refusal: c.json({ error: 'this read requires the scope org.grants on org' }, 403) }
  }

  app.get('/api/v1/admin/roles', async (c) => {
    const entered = await administrator(c)
    if ('refusal' in entered) return entered.refusal
    const requests = await readRequests(pool)
    // A directory that does not answer costs the names of the groups, not the page.
    const groups = await listDirectoryGroups(config).catch(() => [])
    const names = new Map(groups.map((group) => [group.id, group.name]))
    const teams = new Set(teamsOf(entered.log).map((team) => team.name))
    return c.json(
      rolesOf(grantsOf(entered.log)).map((role) => ({
        ...role,
        holders: role.holders.map(({ principal, resource, scopes }) => ({
          principal: named(principal, names, teams, requests),
          resource,
          scopes,
          ...placeOf(resource, requests),
        })),
      }))
    )
  })

  app.get('/api/v1/admin/audit', async (c) => {
    const entered = await administrator(c)
    if ('refusal' in entered) return entered.refusal
    const query = readAuditQuery((name) => c.req.query(name))
    if ('error' in query) return c.json(query, 400)
    return c.json(auditPage(entered.log, entered.reader, await readRequests(pool), query))
  })

  app.get('/api/v1/admin/audit.csv', async (c) => {
    const entered = await administrator(c)
    if ('refusal' in entered) return entered.refusal
    const query = readAuditQuery((name) => c.req.query(name))
    if ('error' in query) return c.json(query, 400)
    const { log, reader } = entered
    const requests = await readRequests(pool)
    const details = auditDetails(log)
    const rows = auditRows(log, reader, requests, query)
    async function* lines(): AsyncGenerator<string> {
      yield `\uFEFF${csvLine(['seq', 'at', 'actor', 'actor_id', 'action', 'type', 'kind', 'target_type', 'target', 'target_id', 'before', 'after', 'changes', 'agent', 'agent_id', 'prepared_by', 'prepared_changed', 'stands_for'])}`
      for (const row of rows) {
        const detail: AuditDetail = details.get(row.seq)?.() ?? {}
        yield csvLine([
          row.seq,
          new Date(row.at).toISOString(),
          row.actor?.displayName,
          row.actor?.id,
          row.action,
          row.type,
          row.kind,
          row.target.type,
          row.target.label,
          row.target.id,
          detail.before === undefined ? undefined : JSON.stringify(detail.before),
          detail.after === undefined ? undefined : JSON.stringify(detail.after),
          detail.changes?.map(({ path, message }) => `${path}: ${message}`).join('\n'),
          row.agent?.name,
          row.agent?.id,
          row.prepared?.agent?.name,
          row.prepared?.changed,
          row.standsFor?.displayName,
        ])
      }
    }
    return door.csv(c, 'audit-log', lines())
  })
}

/** One page of the audit log for one reader, with what each change of configuration did. */
export function auditPage(
  log: Log,
  reader: Reader,
  requests: RequestIndex,
  query: AuditQuery
): { readonly items: readonly (AuditRow & AuditDetail)[]; readonly nextBefore?: number } {
  const page: AuditRow[] = []
  let more = false
  for (const row of auditRows(log, reader, requests, query)) {
    if (page.length === query.limit) {
      more = true
      break
    }
    page.push(row)
  }
  const details = auditDetails(log)
  const last = page.at(-1)?.seq
  return {
    items: page.map((row) => ({ ...row, ...details.get(row.seq)?.() })),
    ...(more && last !== undefined ? { nextBefore: last } : {}),
  }
}

function named(
  principal: string,
  groups: ReadonlyMap<string, string>,
  teams: ReadonlySet<string>,
  requests: RequestIndex
) {
  const bare = principal.replace(/^(group|team):/, '')
  const group = groups.get(bare)
  if (principal.startsWith('group:') || group !== undefined) {
    return { id: principal, displayName: group ?? bare, type: 'group' }
  }
  if (principal.startsWith('team:') || teams.has(principal)) {
    return { id: principal, displayName: bare, type: 'team' }
  }
  return { id: principal, displayName: requests.nameOf(principal) ?? principal, type: 'user' }
}

function placeOf(resource: string, requests: RequestIndex) {
  const [, flowSlug, step] = /^flow:([^/]+)(?:\/step:(.+))?$/.exec(resource) ?? []
  if (flowSlug === undefined || flowSlug === '*') return {}
  return {
    flowSlug,
    flowTitle: requests.titleOf(flowSlug),
    ...(step === undefined ? {} : { step }),
  }
}

/* ---- The audit log ---------------------------------------------------------- */

export type AuditQuery = {
  readonly actor?: string
  /** Only what this agent did (AG-5). */
  readonly agent?: string
  readonly type?: string
  readonly kind?: AuditKind
  readonly target?: string
  readonly q?: string
  readonly from?: number
  readonly to?: number
  readonly before?: number
  readonly limit: number
}

export function readAuditQuery(
  read: (name: string) => string | undefined
): AuditQuery | { readonly error: string } {
  const text = (name: string): string | undefined => read(name)?.trim() || undefined
  const kind = text('kind')
  if (kind !== undefined && !AUDIT_KINDS.includes(kind as AuditKind)) {
    return { error: `kind is one of ${AUDIT_KINDS.join(', ')}` }
  }
  const day = (name: string, end: number): number | undefined => {
    const value = text(name)
    if (value === undefined) return undefined
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) + end : Number.NaN
  }
  const [from, to] = [day('from', 0), day('to', DAY_MS - 1)]
  if (Number.isNaN(from) || Number.isNaN(to))
    return { error: 'from and to are days, as YYYY-MM-DD' }
  const limit = Number(text('limit') ?? DEFAULT_LIMIT)
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return { error: `limit is a whole number from 1 to ${MAX_LIMIT}` }
  }
  const before = text('before') === undefined ? undefined : Number(text('before'))
  if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) {
    return { error: 'before is the seq of an entry' }
  }
  const only = (name: 'actor' | 'agent' | 'type' | 'target' | 'q') => {
    const value = text(name)
    return value === undefined ? {} : { [name]: value }
  }
  return {
    ...only('actor'),
    ...only('agent'),
    ...only('type'),
    ...only('target'),
    ...only('q'),
    ...(kind === undefined ? {} : { kind: kind as AuditKind }),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    ...(before === undefined ? {} : { before }),
    limit,
  }
}

type AuditRow = {
  readonly seq: number
  readonly at: number
  readonly actor?: { readonly id: string; readonly displayName: string }
  /** The person that the actor stood in for (AS-8). */
  readonly standsFor?: { readonly id: string; readonly displayName: string }
  /** The agent that did it for the actor (AG-2). */
  readonly agent?: AgentRef
  /** On a decision, what an agent had prepared for it (AG-4). */
  readonly prepared?: PreparedUse & { readonly agent?: AgentRef }
  readonly type: string
  readonly kind: AuditKind
  readonly action: string
  readonly target: { readonly type: string; readonly id: string; readonly label: string }
  readonly step?: string
  /** The part of the step that it is about (WF-6). */
  readonly part?: string
  readonly outcome?: string
  /** What the form calls them (ADR 0032). */
  readonly stepLabel?: string
  readonly partLabel?: string
  readonly outcomeLabel?: string
  readonly comment?: string
  readonly reason?: string
}

/**
 * The entries that match, the newest first. They leave out what the change feed
 * leaves out (VT-4, VT-8, ADR 0021): the audit of who did what is no way to read
 * a comment or an answer.
 */
export function* auditRows(
  log: Log,
  reader: Reader,
  requests: Pick<RequestIndex, 'get' | 'labelsOf' | 'nameOf' | 'titleOf'>,
  query: AuditQuery
): Generator<AuditRow> {
  const events = new Map(log.map((event) => [event.seq, event]))
  const shown = eventsFor(reader, log)
  const words = query.q?.toLowerCase()
  const feed = timelineFor(log, {
    reader: reader.id,
    order: 'desc',
    ...(query.type === undefined ? {} : { type: query.type }),
    ...(query.before === undefined ? {} : { before: query.before }),
  })
  for (const entry of feed) {
    const event = events.get(entry.seq)
    if (event === undefined) continue
    if (query.from !== undefined && entry.at < query.from) continue
    if (query.to !== undefined && entry.at > query.to) continue
    if (query.actor !== undefined && entry.actor !== query.actor) continue
    if (query.agent !== undefined && entry.via !== query.agent) continue
    const kind = auditKind(entry.type)
    if (query.kind !== undefined && kind !== query.kind) continue
    const target = targetOf(entry, event, requests)
    if (query.target !== undefined && ![target.id, target.label].includes(query.target)) continue
    const labels = requests.labelsOf(
      entry.instance,
      entry.step,
      isPreparation(entry.type) ? undefined : entry.outcome,
      partsIn(entry)
    )
    const action = auditAction(
      event,
      entry.outcome === undefined || labels.outcomeLabel === undefined
        ? undefined
        : { [entry.outcome]: labels.outcomeLabel }
    )
    const actor = entry.actor === undefined ? '' : (requests.nameOf(entry.actor) ?? entry.actor)
    if (
      words !== undefined &&
      !`${action}\n${target.label}\n${actor}\n${agentRef(log, entry.via)?.name ?? ''}`
        .toLowerCase()
        .includes(words)
    )
      continue
    // Only an entry that is about to show needs the rights on its request.
    const read = shown(event)
    if (read === undefined) continue
    const { seq, at, type, step, part, reason, standsFor } = entry
    // What an agent proposed is no outcome of the request (AG-4).
    const outcome = isPreparation(type) ? undefined : entry.outcome
    const { agent, prepared } = withAgents(log, { via: entry.via, prepared: entry.prepared })
    const comment = [read.payload.comment, read.payload.text].includes(entry.comment)
      ? entry.comment
      : undefined
    yield {
      seq,
      at,
      ...(entry.actor === undefined ? {} : { actor: { id: entry.actor, displayName: actor } }),
      ...(standsFor === undefined
        ? {}
        : {
            standsFor: { id: standsFor, displayName: requests.nameOf(standsFor) ?? standsFor },
          }),
      ...(agent === undefined ? {} : { agent }),
      ...(prepared === undefined ? {} : { prepared }),
      type,
      kind,
      action,
      target,
      ...(step === undefined ? {} : { step }),
      ...(part === undefined ? {} : { part }),
      ...(outcome === undefined ? {} : { outcome }),
      ...labels,
      ...(comment === undefined ? {} : { comment }),
      ...(reason === undefined ? {} : { reason }),
    }
  }
}

function targetOf(
  entry: TimelineEntry,
  event: Event,
  requests: Pick<RequestIndex, 'get' | 'nameOf' | 'titleOf'>
): AuditRow['target'] {
  const { payload } = event
  if (entry.instance !== undefined) {
    const label = requests.get(entry.instance)?.number ?? entry.instance
    return { type: 'request', id: entry.instance, label }
  }
  if (typeof payload.agent === 'string') {
    return { type: 'agent', id: payload.agent, label: String(payload.name) }
  }
  if (entry.team !== undefined) return { type: 'team', id: entry.team, label: entry.team }
  // The change feed names nobody when a person changed something about themselves.
  const person =
    entry.person ??
    (entry.type.startsWith('user.') || entry.type.startsWith('config.grant.')
      ? payload.principal
      : entry.type.startsWith('identity.')
        ? payload.id
        : entry.type.startsWith('config.absence.')
          ? payload.person
          : entry.type.startsWith('config.setting.')
            ? entry.actor
            : undefined)
  if (typeof person === 'string') {
    return { type: 'person', id: person, label: requests.nameOf(person) ?? person }
  }
  if (typeof payload.connector === 'string') {
    return { type: 'connector', id: payload.connector, label: payload.connector }
  }
  if (typeof payload.view === 'string') {
    return { type: 'view', id: payload.view, label: String(payload.name ?? payload.view) }
  }
  if (entry.flow !== undefined) {
    return { type: 'form', id: entry.flow, label: requests.titleOf(entry.flow) }
  }
  return { type: 'organization', id: 'org', label: 'Organization' }
}
