// Issue #216, I1, I2, I4, I5, I14, ADR 0004, ADR 0012, ADR 0013: the thin SQL
// layer over PostgreSQL. `events` is the append-only log and every other table
// is a projection of it, except `sessions` and `oidc_attempts`, which are
// operational state that expires (ADR 0013). A write appends the event, updates
// the projections its type feeds and commits in one transaction (I2); a retry
// with the same operation id writes nothing (I1).
//
// Issue #220, DF-1, DF-2, DF-4: `flows` and `flow_versions` project the flow
// lifecycle. A definition change names its flow, a publication names its slug,
// and the title change names its flow, so a rebuild folds the draft, the list
// and the published versions from the log alone (I4).

import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { Client, escapeIdentifier, Pool, type PoolClient } from 'pg'
import {
  ABSENCE_CHANGE_TYPE,
  ABSENCE_ENDED,
  ABSENCE_STARTED,
  absencesOf,
  awayAt,
} from '../engine/absence.js'
import { nextStep, STEP_CLAIMED, STEP_COMPLETED } from '../engine/action.js'
import { type ActingAgent, AGENT_CHANGE_TYPE, narrowGrants } from '../engine/agents.js'
import type { Grant } from '../engine/authorize.js'
import type { BoardInstance, OpenTask } from '../engine/board.js'
import { DECIDER_REMOVED, STEP_DECIDED } from '../engine/decide.js'
import {
  DEFINITION_CHANGED,
  type FlowDefinition,
  type FlowStep,
  type JsonValue,
  parse,
} from '../engine/definition.js'
import { FILE_REDACTED } from '../engine/files.js'
import { DEFINITION_PUBLISHED, FLOW_TITLE, type Flow, publishedByHash } from '../engine/flow.js'
import { flowOwner, GRANT_CHANGE_TYPE, grantsOf } from '../engine/grants.js'
import {
  approvalsOf,
  currentRound,
  type GroupRound,
  groupCompletionOf,
  type PartState,
  partStates,
  pendingOf,
  requiredOf,
} from '../engine/group.js'
import type { Assignee } from '../engine/instance.js'
import { contentHash, mergeAssignees } from '../engine/instance.js'
import { instanceOf, type ProjectedInstance } from '../engine/instances.js'
import { deprovisionedOf, USER_DEPROVISIONED, USER_PROVISIONED } from '../engine/membership.js'
import { type Event, eventsOfInstance, type Log, type Operation } from '../engine/operation.js'
import { type OutboxEntry, outboxOfEvent } from '../engine/outbox.js'
import { type OpenRequest, periodEnded, periodStarted } from '../engine/period.js'
import {
  assigneesAddedBy,
  escalationAddsOfEvent,
  escalationAssigneesOfEvent,
  MINUTE_MS,
  stepOfPart,
  TIMER_FIRED,
  timerEntriesFor,
} from '../engine/reminders.js'
import { UNROUTABLE_QUEUE } from '../engine/routing.js'
import { STEP_SENT_BACK } from '../engine/sendBack.js'
import { copiedToStandIns, waitsByName } from '../engine/standing.js'
import {
  assignmentEmails,
  DRAFT_EDITED,
  INSTANCE_STARTED,
  INSTANCE_SUBMITTED,
} from '../engine/submission.js'
import { STEP_TAKEN_OVER } from '../engine/takeover.js'
import { TEAM_CHANGE_TYPE, teamMembership } from '../engine/teams.js'
import { trackerOf } from '../engine/tracker.js'
import {
  EVENT_UNDONE,
  type SentMail,
  standingEvents,
  TASK_REASSIGNED,
  TASK_RELEASED,
} from '../engine/undo.js'
import { DRAFT_REBOUND } from '../engine/version.js'
import { INSTANCE_CANCELLED, INSTANCE_UNDONE, INSTANCE_WITHDRAWN } from '../engine/withdraw.js'
import { newCsrfToken, newOperationId, newStateId } from './ids.js'
import {
  cancelStepTimers,
  scheduleNextReminder,
  scheduleStepTimers,
  settlePartTimers,
  timerEntry,
  timerFiredOperation,
  timerRecipient,
} from './timers.js'

/** The event that records a change to the profile cache (ID-4, ADR 0012). */
export const PRINCIPAL_UPDATED_TYPE = 'identity.principal.updated@1'

/** One cached directory profile. `id` is the Keycloak subject (ID-4). */
export type Principal = {
  readonly id: string
  readonly displayName: string
  readonly email?: string
  readonly groups: readonly string[]
  /** The agent that acts for them, when the request came in with its key (AG-1). It is no part of the profile. */
  readonly agent?: ActingAgent
}

/** One flow in the list, from the `flows` projection (#220, DF-2, DF-4). */
export type FlowSummaryRow = {
  readonly slug: string
  readonly title?: string
  /** What the form is for and the group it stands in (ADR 0032), as the newest version says. */
  readonly description?: string
  readonly category?: string
  readonly draftVersion: number
  readonly publishedVersion?: number
  readonly updatedAt: number
}

/** The draft and the published versions of one flow, from the projections (#220). */
export type StoredFlow = {
  readonly flow: Flow
  readonly title?: string
  readonly draftVersion: number
  readonly updatedAt: number
}

/** One inbox tab (VT-1). */
export type InboxTab = 'my' | 'available' | 'started'

/**
 * One row of the inbox, from the `instances` and `tasks` projections (VT-1,
 * VT-2, S14). `taskState` is the projection's task state; `instanceStatus` is
 * the instance's status, which the API maps to an inbox state when a current
 * step has no task row. `lastActivityAt` is the newest event on the instance.
 */
export type InboxRow = {
  readonly instanceId: string
  readonly flowSlug: string
  readonly step: string
  readonly taskState: string | null
  readonly instanceStatus: string
  readonly holder: string | null
  readonly dueAt: number | null
  /** How many approvals a group step needs and has (AS-7); null on any other step. */
  readonly required: number | null
  readonly approvals: number | null
  readonly lastActivityAt: number
}

/** One server-side session row (ADR 0012). */
export type SessionRow = {
  readonly id: string
  readonly principalId: string
  readonly csrfToken: string
  readonly createdAt: number
  readonly expiresAt: number
  readonly lastSeenAt: number
  readonly revokedAt: number | null
  readonly refreshToken: string | null
}

/** The result of appending one operation: whether it was new, and its sequence. */
export type AppendResult = { readonly inserted: boolean; readonly seq: number | null }

/**
 * What an operation was decided on (I5, ADR 0017): each instance it acts on
 * with the newest event of it that the engine read, the position of the log
 * for who may act, and the flow whose draft the writer read.
 */
export type AppendBasis = {
  readonly instances?: ReadonlyMap<string, number>
  /** No grant, team, account or agent changed after this position (I8). */
  readonly rights?: number
  /** No absence changed after this position, so nobody stands in on an old one (AS-8). */
  readonly absences?: number
  /** Nobody changed this flow after this position (S03), and the draft still has this hash (ADR 0022). */
  readonly flow?: { readonly slug: string; readonly seq: number; readonly draftHash?: string }
}

/** Something the engine read moved on, so nothing was appended (I5): read the log and decide again. */
export class StaleBasis extends Error {}

/** The key of the agent behind an operation ended before the operation could land (AG-5). */
export class AgentEnded extends Error {}

/** The basis of an operation on some instances, from the log the engine decided on. */
export function basisOf(log: Log, instanceIds: readonly string[]): AppendBasis {
  return {
    instances: new Map(instanceIds.map((id) => [id, eventsOfInstance(log, id).at(-1)?.seq ?? 0])),
    rights: log.at(-1)?.seq ?? 0,
  }
}

/** The event that records a seed profile clear (DE-4, I14). It is internal: no interface reads it. */
export const SEED_CLEARED_TYPE = 'seed.cleared@1'

/** One kind of record that a seed profile created (DE-4). */
export type SeedRecordKind = 'user' | 'group' | 'team' | 'flow' | 'instance' | 'grant'

/** One record that a seed profile created, marked in `seed_records` (DE-4). */
export type SeedRecord = {
  readonly profile: string
  readonly kind: SeedRecordKind
  readonly id: string
  readonly createdAt: number
  readonly clearedAt: number | null
}

/** A seed record before it is stored. */
export type NewSeedRecord = {
  readonly profile: string
  readonly kind: SeedRecordKind
  readonly id: string
  readonly createdAt: number
}

/** The result of appending a seed run: the operations and their records. */
export type SeedAppendResult = {
  readonly operations: number
  readonly records: number
}

/** The events that rebuild derived state from the log (I4, DE-4). */
export type SeedClearResult = {
  readonly records: readonly SeedRecord[]
  readonly operationId: string
}

/** Create the connection pool that the server and the worker share. */
export function createPool(databaseUrl: string): Pool {
  const pool = new Pool({ connectionString: databaseUrl, max: 10 })
  // An idle connection that PostgreSQL drops, as in a restart, is replaced on
  // the next query. Without a listener the event would end the process.
  pool.on('error', (error) => {
    process.stderr.write(`coforms: a database connection was lost: ${error.message}\n`)
  })
  return pool
}

/** The advisory lock of the log, one number for every process on the database. */
const LOG_LOCK = 0x0c0f0245

/**
 * Take the log's turn until this transaction ends (I4, RT-1). PostgreSQL gives
 * out `seq` before a commit, so without a turn event 11 could show before
 * event 10, and a reader that continues after 11 would never see 10. Every
 * transaction that may append takes the turn first, before any row lock.
 */
async function takeLogTurn(client: PoolClient): Promise<void> {
  await client.query('select pg_advisory_xact_lock($1)', [LOG_LOCK])
}

/** Create the database that a URL names, when it does not exist (DE-1). */
export async function createDatabaseIfMissing(databaseUrl: string): Promise<void> {
  const url = new URL(databaseUrl)
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''))
  if (name === '') throw new Error('the database URL names no database')
  const adminUrl = new URL(databaseUrl)
  adminUrl.pathname = '/postgres'
  const client = new Client({ connectionString: adminUrl.toString() })
  await client.connect()
  try {
    const found = await client.query('select 1 from pg_database where datname = $1', [name])
    if (found.rowCount === 0) {
      // `CREATE DATABASE` takes an identifier, not a bind parameter (DE-1).
      const statement = ['create database', escapeIdentifier(name)].join(' ')
      await client.query(statement)
    }
  } finally {
    await client.end()
  }
}

/** Apply every migration that the database does not have, each in one transaction. */
export async function runMigrations(pool: Pool): Promise<readonly string[]> {
  const versions = migrationFiles()
  const client = await pool.connect()
  try {
    await client.query('begin')
    await client.query(
      'create table if not exists schema_migrations (version text primary key, applied_at bigint not null)'
    )
    const applied = await client.query<{ version: string }>('select version from schema_migrations')
    const done = new Set(applied.rows.map((row) => row.version))
    const appliedNow: string[] = []
    for (const file of versions) {
      if (done.has(file.version)) continue
      await client.query(readFileSync(file.path, 'utf8'))
      await client.query('insert into schema_migrations (version, applied_at) values ($1, $2)', [
        file.version,
        Date.now(),
      ])
      appliedNow.push(file.version)
    }
    await client.query('commit')
    // The versions applied by this run: an upgrade on a migrated store applies
    // none and says so (DE-5).
    return appliedNow
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}

/** The applied and pending migration versions (DE-5, ADR 0011). */
export async function migrationStatus(
  pool: Pool
): Promise<{ readonly applied: readonly string[]; readonly pending: readonly string[] }> {
  const versions = migrationFiles().map((file) => file.version)
  try {
    const result = await pool.query<{ version: string }>('select version from schema_migrations')
    const applied = new Set(result.rows.map((row) => row.version))
    return {
      applied: versions.filter((version) => applied.has(version)),
      pending: versions.filter((version) => !applied.has(version)),
    }
  } catch (error) {
    if (isMissingTable(error)) return { applied: [], pending: versions }
    throw error
  }
}

/**
 * Append one operation and update the projections that its type feeds, in one
 * transaction (I2). A second append of the same operation ID writes nothing
 * (I1). The event keeps the operation's ID, time and actor (I4, I14).
 */
export async function appendOperation(
  pool: Pool,
  operation: Operation,
  basis?: AppendBasis
): Promise<AppendResult> {
  const [result] = await appendOperations(pool, [operation], basis)
  if (result === undefined) throw new Error('events: the append answered nothing')
  return result
}

/**
 * Append several operations in one transaction, in order (I2, I4, #267): a
 * deprovision releases every held task and records the account together, so
 * a crash leaves either all of them or none on the log. Each operation keeps
 * its own id, so a second append of the same ids writes nothing (I1). With a
 * basis, an instance that has a newer event throws `StaleBasis` and nothing is
 * appended (I5).
 */
export async function appendOperations(
  pool: Pool,
  operations: readonly Operation[],
  basis: AppendBasis = {}
): Promise<readonly AppendResult[]> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    await takeLogTurn(client)
    await assertBasis(client, basis)
    const results: AppendResult[] = []
    for (const operation of operations) results.push(await appendOperationIn(client, operation))
    await client.query('commit')
    return results
  } catch (error) {
    await client.query('rollback')
    // Two appends that PostgreSQL found waiting for each other: one goes on,
    // and this one starts again.
    if ((error as { code?: string }).code === '40P01') {
      throw new StaleBasis('the append met another one, retry')
    }
    throw error
  } finally {
    client.release()
  }
}

/** The events that change who may act (I8). */
const RIGHTS_TYPES = [GRANT_CHANGE_TYPE, TEAM_CHANGE_TYPE, USER_DEPROVISIONED, AGENT_CHANGE_TYPE]

/**
 * Check that nothing the engine read moved on since it decided (I5). This
 * transaction has the log's turn, so no other append can come between the
 * check and the commit.
 */
async function assertBasis(client: PoolClient, basis: AppendBasis): Promise<void> {
  for (const [instanceId, seq] of basis.instances ?? []) {
    const newer = await client.query(
      `select 1 from events where payload->>'instanceId' = $1 and seq > $2 limit 1`,
      [instanceId, seq]
    )
    if (newer.rows.length > 0) {
      throw new StaleBasis(`the instance ${instanceId} changed, read it again`)
    }
  }
  if (basis.rights !== undefined) {
    const newer = await client.query(
      'select 1 from events where seq > $1 and type = any($2::text[]) limit 1',
      [basis.rights, RIGHTS_TYPES]
    )
    if (newer.rows.length > 0) throw new StaleBasis('the grants changed, read them again')
  }
  if (basis.absences !== undefined) {
    const newer = await client.query('select 1 from events where seq > $1 and type = $2 limit 1', [
      basis.absences,
      ABSENCE_CHANGE_TYPE,
    ])
    if (newer.rows.length > 0) throw new StaleBasis('an absence changed, read it again')
  }
  if (basis.flow !== undefined) {
    const newer = await client.query(
      `select 1 from events where seq > $1 and type like 'config.%'
         and $2 in (payload->>'flow', payload->>'slug') limit 1`,
      [basis.flow.seq, basis.flow.slug]
    )
    if (newer.rows.length > 0) {
      throw new StaleBasis(`the flow ${basis.flow.slug} changed, read it again`)
    }
    // A save of the builder moves the draft without an event (ADR 0022).
    if (basis.flow.draftHash !== undefined) {
      const draft = await client.query<{ draft_hash: string | null }>(
        'select draft_hash from flows where slug = $1',
        [basis.flow.slug]
      )
      if (draft.rows.length > 0 && draft.rows[0].draft_hash !== basis.flow.draftHash) {
        throw new StaleBasis(`the draft of ${basis.flow.slug} changed, read it again`)
      }
    }
  }
}

/** Every write of an agent passes here in the log's turn, so none lands after its end, by any route (AG-5). */
async function assertAgentStands(client: PoolClient, agent: string): Promise<void> {
  const ended = await client.query(
    `select 1 from events where type = $1 and payload->>'agent' = $2
       and payload->>'change' = 'ended' limit 1`,
    [AGENT_CHANGE_TYPE, agent]
  )
  if (ended.rows.length > 0) throw new AgentEnded('the key ended')
}

/** Append one operation and fold its projection inside an open transaction (I2, I4). */
async function appendOperationIn(
  client: PoolClient,
  operation: Operation,
  notify = true
): Promise<AppendResult> {
  // What another person left in the draft goes on the log first, under their name (ADR 0022, I14).
  if (operation.type === DEFINITION_CHANGED) await settleIn(client, operation.payload.flow)
  if (operation.type === DEFINITION_PUBLISHED) await settleIn(client, operation.payload.slug)
  if (operation.via !== undefined) await assertAgentStands(client, operation.via)
  const result = await client.query<{ seq: string }>(
    `insert into events (operation_id, type, at, actor, payload, received_at, via)
     values ($1, $2, $3, $4, $5::jsonb, $6, $7)
     on conflict (operation_id) do nothing
     returning seq`,
    [
      operation.id,
      operation.type,
      operation.at,
      operation.actor ?? null,
      JSON.stringify(operation.payload),
      operation.receivedAt ?? null,
      operation.via ?? null,
    ]
  )
  const seq = result.rows[0]?.seq
  if (seq !== undefined) {
    await projectEvent(client, {
      seq: Number(seq),
      operationId: operation.id,
      type: operation.type,
      at: operation.at,
      actor: operation.actor,
      ...(operation.via === undefined ? {} : { via: operation.via }),
      payload: operation.payload,
    })
    // Every process that follows the log learns of the append (#260, RT-1):
    // the notification carries the seq only, and it fires with the commit.
    if (notify) await client.query('select pg_notify($1, $2)', [LOG_CHANNEL, String(seq)])
  }
  return { inserted: seq !== undefined, seq: seq === undefined ? null : Number(seq) }
}

/** How long an author pauses before the log gets their saves as one change (ADR 0022). */
export const SAVE_QUIET_MS = 60_000

/** How many copies of a draft stay as the base of a merge (S03, ADR 0022). */
const SAVED_COPIES = 20

/**
 * Save the working draft of a flow (DF-3, S03, ADR 0022). The operation waits in
 * `flow_saves` and replaces the one that the same person left there, so the log
 * gets one change for a stretch of typing. A save by another person first puts
 * the waiting one on the log (I14). It is durable when this returns, and the
 * draft that everybody reads is the saved one.
 */
export async function saveDraft(
  pool: Pool,
  operation: Operation,
  basis: NonNullable<AppendBasis['flow']>
): Promise<void> {
  const { flow: slug, definition } = operation.payload as {
    flow: string
    definition: FlowDefinition
  }
  await inLogTurn(pool, async (client) => {
    await assertBasis(client, { flow: basis })
    const waiting = await client.query<{ actor: string }>(
      'select actor from flow_saves where slug = $1 and pending',
      [slug]
    )
    if (waiting.rows[0] !== undefined && waiting.rows[0].actor !== operation.actor) {
      await settleIn(client, slug)
    }
    const hash = contentHash(definition)
    const text = JSON.stringify(definition)
    await client.query('update flow_saves set pending = false where slug = $1 and pending', [slug])
    await client.query(
      `insert into flow_saves (slug, draft_hash, definition, operation_id, actor, at, pending)
       values ($1, $2, $3::jsonb, $4, $5, $6, true)`,
      [slug, hash, text, operation.id, operation.actor, operation.at]
    )
    await client.query(
      `delete from flow_saves where slug = $1 and id <=
         (select id from flow_saves where slug = $1 order by id desc offset $2 limit 1)`,
      [slug, SAVED_COPIES]
    )
    await client.query(
      `update flows set draft = $2::jsonb, draft_hash = $3, updated_at = greatest(updated_at, $4)
       where slug = $1`,
      [slug, text, hash, operation.at]
    )
    await client.query('select pg_notify($1, $2)', [DRAFT_CHANNEL, slug])
  })
}

/** Put the waiting save of one flow on the log now: before a dry run of the draft (ADR 0022). */
export async function settleDraft(pool: Pool, slug: string): Promise<void> {
  if ((await draftSavedBy(pool, slug)) === undefined) return
  await inLogTurn(pool, (client) => settleIn(client, slug))
}

/**
 * Put every save on the log whose author stopped before `savedBefore` (ADR 0022,
 * I14). The worker passes the time a minute ago, and a backup passes no time.
 */
export async function settleDrafts(
  pool: Pool,
  savedBefore = Number.MAX_SAFE_INTEGER
): Promise<number> {
  const quiet = await pool.query<{ slug: string }>(
    'select slug from flow_saves where pending and at <= $1 order by id',
    [savedBefore]
  )
  for (const { slug } of quiet.rows) {
    await inLogTurn(pool, (client) => settleIn(client, slug, savedBefore))
  }
  return quiet.rows.length
}

/** Who saved the draft since its last change on the log, or undefined (I14, ADR 0022). */
export async function draftSavedBy(pool: Pool, slug: string): Promise<string | undefined> {
  const result = await pool.query<{ actor: string }>(
    'select actor from flow_saves where slug = $1 and pending',
    [slug]
  )
  return result.rows[0]?.actor
}

/** One of the newest copies of a draft by its hash, for the base of a merge (S03, ADR 0022). */
export async function savedCopy(
  pool: Pool,
  slug: string,
  hash: string
): Promise<FlowDefinition | undefined> {
  const result = await pool.query<{ definition: unknown }>(
    'select definition from flow_saves where slug = $1 and draft_hash = $2 order by id desc limit 1',
    [slug, hash]
  )
  const row = result.rows[0]
  return row === undefined ? undefined : readStoredDefinition(row.definition, `copy of ${slug}`)
}

/** Append the waiting save of one flow, with its own id, author and time (I1, I4, I14). */
async function settleIn(
  client: PoolClient,
  slug: unknown,
  savedBefore = Number.MAX_SAFE_INTEGER
): Promise<void> {
  const settled = await client.query<{
    definition: unknown
    operation_id: string
    actor: string
    at: string
  }>(
    `update flow_saves set pending = false where slug = $1 and pending and at <= $2
     returning definition, operation_id, actor, at`,
    [slug, savedBefore]
  )
  const row = settled.rows[0]
  if (row === undefined) return
  await appendOperationIn(client, {
    id: row.operation_id,
    type: DEFINITION_CHANGED,
    at: Number(row.at),
    actor: row.actor,
    payload: { flow: slug, definition: readStoredDefinition(row.definition, `save of ${slug}`) },
  })
}

/** Run some writes in one transaction that has the log's turn. */
async function inLogTurn(pool: Pool, work: (client: PoolClient) => Promise<void>): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    await takeLogTurn(client)
    await work(client)
    await client.query('commit')
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}

/**
 * Claim and fire the due timers of every task in one transaction each (SE-3,
 * SE-4, SE-5, I2, I3). The claim is `for update skip locked`, so two workers
 * never fire the same timer, and the `timer.fired@1` event and the fired mark
 * commit together: a crash before the commit leaves the timer due, and a crash
 * after it leaves the timer fired. The event carries the one outbox entry that
 * the timer stands for, which `projectEvent` inserts in the same transaction.
 * A cancelled, fired or future timer is never claimed.
 */
export async function fireDueTimers(
  pool: Pool,
  now: number,
  limit = 20,
  groupMembers?: ReadonlyMap<string, readonly string[]>
): Promise<number> {
  const waiting = await pool.query(
    `select 1 from timers
     where cancelled_at is null and fired_at is null and fire_at <= $1 limit 1`,
    [now]
  )
  if (waiting.rows.length === 0) return 0
  const client = await pool.connect()
  try {
    await client.query('begin')
    await takeLogTurn(client)
    const due = await client.query<{
      id: string
      kind: 'reminder' | 'escalation'
      fire_at: string
      instance_id: string
      step: string
      payload: Record<string, unknown>
    }>(
      `select id, kind, fire_at, instance_id, step, payload
       from timers
       where cancelled_at is null and fired_at is null and fire_at <= $1
       order by fire_at, id
       limit $2
       for update skip locked`,
      [now, limit]
    )
    if (due.rows.length === 0) {
      await client.query('commit')
      return 0
    }
    for (const row of due.rows) {
      // I4, I6, I13: an escalation resolves its targets at the firing time and
      // records the members on the event, so a group add replays from the log
      // without a directory read at rebuild time. The team membership is the
      // log prefix before this firing, exactly as the read folds it.
      const added =
        row.kind === 'escalation'
          ? await assigneesAtFiring(client, row.step, row.payload, groupMembers)
          : []
      const timer = {
        id: row.id,
        kind: row.kind,
        fireAt: Number(row.fire_at),
        instanceId: row.instance_id,
        step: row.step,
        payload: row.payload,
      }
      const outbox = await timerEmails(client, row, timerEntry(timer), added, now)
      await appendOperationIn(client, timerFiredOperation(timer, now, added, outbox))
    }
    await client.query('commit')
    return due.rows.length
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}

/**
 * The emails of one timer (SE-3, SE-4). On a group step each person it waits
 * for at this moment gets their own, and the people an escalation adds get
 * the assignment (AS-7); on any other step it is the one entry. The timer of a
 * part is about the people of that part (WF-6). Whoever stands in for one of
 * them now gets a copy (AS-8).
 */
async function timerEmails(
  client: PoolClient,
  task: { readonly instance_id: string; readonly step: string },
  entry: OutboxEntry,
  added: readonly Assignee[],
  now: number
): Promise<readonly OutboxEntry[]> {
  const entries = await emailsOfTimer(client, task, entry, added)
  const away = awayAt(await readEventsOfTypes(client, ABSENCE_TYPES), now)
  if (away.length === 0) return entries
  const { rows } = await client.query<{ last: string }>('select max(seq) as last from events')
  const log = await readInstanceLog(client, task.instance_id, Number(rows[0]?.last ?? 0))
  const instance = instanceOf(log, task.instance_id)
  if (instance === undefined) return entries
  return copiedToStandIns(entries, (person) => waitsByName(instance, person), {
    away,
    flow: instance.flow,
    ...(instance.starter === undefined ? {} : { starter: instance.starter }),
  })
}

async function emailsOfTimer(
  client: PoolClient,
  task: { readonly instance_id: string; readonly step: string },
  entry: OutboxEntry,
  added: readonly Assignee[]
): Promise<readonly OutboxEntry[]> {
  type People = { readonly pending: readonly string[]; readonly deciders: readonly string[] }
  const result = await client.query<{
    completion: (People & { readonly parts?: readonly (People & { key: string })[] }) | null
  }>('select completion from tasks where instance_id = $1 and step = $2', [
    task.instance_id,
    task.step,
  ])
  const whole = result.rows[0]?.completion
  if (whole === null || whole === undefined) return [entry]
  const { part } = entry.payload
  const round = whole.parts?.find(({ key }) => key === part) ?? whole
  const joining = added.map((assignee) => ({
    ...assignee,
    members: assignee.members.filter((member) => !round.deciders.includes(member)),
  }))
  return [...timerEntriesFor(entry, round.pending), ...assignmentEmails(joining)]
}

/**
 * The assignees that one escalation firing adds (SE-4, AS-4, I13). The labels
 * come from the timer row's payload, and the membership is the team projection
 * up to this firing plus the caller's group snapshot. The result is recorded
 * on the `timer.fired@1` event, so a rebuild and a read reproduce it (I4, I6).
 */
async function assigneesAtFiring(
  client: PoolClient,
  step: string,
  payload: Readonly<Record<string, unknown>>,
  groupMembers: ReadonlyMap<string, readonly string[]> | undefined
): Promise<readonly Assignee[]> {
  const adds = payload.adds
  const labels = Array.isArray(adds)
    ? adds.filter((label): label is string => typeof label === 'string')
    : []
  if (labels.length === 0) return []
  const current = await client.query<{ seq: string | null }>('select max(seq) as seq from events')
  const teams = await teamMembershipAt(client, Number(current.rows[0]?.seq ?? 0))
  const membership = (principal: string): readonly string[] =>
    groupMembers?.get(principal) ?? teams(principal)
  const part = typeof payload.part === 'string' ? payload.part : undefined
  const accounts = await readEventsOfTypes(client, [USER_DEPROVISIONED, USER_PROVISIONED])
  return assigneesAddedBy(step, labels, membership, part, deprovisionedOf(accounts))
}

/** The events that say who is away and who stands in (AS-8, ID-5). */
export const ABSENCE_TYPES = [ABSENCE_CHANGE_TYPE, USER_DEPROVISIONED, USER_PROVISIONED]

/**
 * Record the ends of the absences whose time has come (AS-8, SE-5, I2, I3), in
 * one transaction each pass. The first message goes to the stand-in with the
 * open tasks, the last to the person with what was decided. A period that was
 * over before a worker saw it begin only ends. The right of a stand-in follows
 * the clock and never waits for this.
 */
export async function fireDueAbsences(pool: Pool, now: number): Promise<number> {
  const due = `over_at is null and (ends_at <= $1 or (started_at is null and starts_at <= $1))`
  const waiting = await pool.query(`select 1 from absences where ${due} limit 1`, [now])
  if (waiting.rows.length === 0) return 0
  const client = await pool.connect()
  try {
    await client.query('begin')
    await takeLogTurn(client)
    const rows = await client.query<{ id: string; start_seq: string; ends_at: string }>(
      `select id, start_seq, ends_at from absences where ${due} order by starts_at, id
       for update skip locked`,
      [now]
    )
    if (rows.rows.length > 0) {
      const log = await readLogWith(client)
      const absences = new Map(absencesOf(log).map((absence) => [absence.id, absence]))
      for (const row of rows.rows) {
        const absence = absences.get(row.id)
        if (absence === undefined) continue
        const over = Number(row.ends_at) <= now
        const id = over ? `absence:${row.id}:ended` : `absence:${row.id}:started:${row.start_seq}`
        const deps = { clock: () => now, ids: () => id }
        await appendOperationIn(
          client,
          over
            ? periodEnded(absence, log, deps)
            : periodStarted(absence, await openRequestsOf(client, log), awayAt(log, now), deps)
        )
      }
    }
    await client.query('commit')
    return rows.rows.length
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}

/** Every open request on the log, with what an alert about it needs (AS-8, I10). */
async function openRequestsOf(client: PoolClient, log: Log): Promise<readonly OpenRequest[]> {
  const { rows } = await client.query<{ id: string }>(
    `select id from instances
     where current_step is not null and submitted and not done and withdrawal is null
       and id not in (
         select id from seed_records where kind = 'instance' and cleared_at is not null
       )
     order by id`
  )
  return rows.flatMap(({ id }) => {
    const instance = instanceOf(log, id)
    if (instance === undefined) return []
    const definition = publishedByHash(log, instance.definitionVersion)?.definition
    if (definition === undefined) return []
    const owner = flowOwner(log, instance.flow) ?? instance.starter ?? ''
    return [{ instance, definition, owner }]
  })
}

/** The channel that every append notifies (#260, RT-1): a process that follows the log listens here. */
export const LOG_CHANNEL = 'coforms_log'

/** The channel that every save of a draft notifies with the slug of the flow (ADR 0022). */
export const DRAFT_CHANNEL = 'coforms_draft'

/** One row of `events`. */
export type EventRow = {
  readonly seq: string
  readonly operation_id: string
  readonly type: string
  readonly at: string
  readonly received_at?: string | null
  readonly actor: string | null
  readonly via?: string | null
  readonly payload: Record<string, unknown>
}

/** One event as the engine reads it (I4). */
export function eventOf(row: EventRow): Event {
  return {
    seq: Number(row.seq),
    operationId: row.operation_id,
    type: row.type,
    at: Number(row.at),
    ...(row.received_at == null ? {} : { receivedAt: Number(row.received_at) }),
    ...(row.actor === null ? {} : { actor: row.actor }),
    ...(row.via == null ? {} : { via: row.via }),
    payload: row.payload,
  }
}

/** The events after one log position, in order (I4): what a follower or a poll reads (#260, RT-1). */
export async function readEventsAfter(pool: Pool, after: number): Promise<readonly Event[]> {
  const result = await pool.query<EventRow>(
    'select seq, operation_id, type, at, received_at, actor, via, payload from events where seq > $1 order by seq',
    [after]
  )
  return result.rows.map(eventOf)
}

/** Read one event by the client-created operation id (I1), or undefined when it is absent. */
export async function readEventByOperation(
  pool: Pool,
  operationId: string
): Promise<Event | undefined> {
  const result = await pool.query<EventRow>(
    'select seq, operation_id, type, at, received_at, actor, via, payload from events where operation_id = $1',
    [operationId]
  )
  const row = result.rows[0]
  if (row === undefined) return undefined
  return eventOf(row)
}

/**
 * Rebuild every projection from the log (I4, ADR 0013). Sessions and OIDC
 * attempts are operational state, so they survive; every derived row is
 * truncated and folded back in sequence order.
 */
export async function rebuild(pool: Pool): Promise<number> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    await takeLogTurn(client)
    const events = await rebuildIn(client)
    await client.query('commit')
    return events
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}

/** Rebuild inside an open transaction. `delivery` is what a backup saved, else what the store holds. */
async function rebuildIn(
  client: PoolClient,
  delivery?: readonly OutboxDelivery[]
): Promise<number> {
  // The outbox rows are derived state (I4), but their delivery columns are
  // operational state beside the log: a rebuild saves them by the
  // deterministic row id and restores them after the fold, so a delivered
  // row is never queued again and a retry of it stays a no-op (I3, SE-1).
  const delivered = delivery ?? (await readOutboxDelivery(client))
  await client.query(
    'truncate grants, principals, flows, flow_versions, instances, tasks, teams, team_members, outbox, timers, request_numbers, absences'
  )
  const events = await readLogWith(client)
  for (const event of events) await projectEvent(client, event)
  // A save that is not on the log yet is still the draft (ADR 0022).
  await client.query(
    `update flows set draft = saved.definition, draft_hash = saved.draft_hash,
                      updated_at = greatest(flows.updated_at, saved.at)
     from flow_saves saved where saved.slug = flows.slug and saved.pending`
  )
  // The seed record is operational state beside the log. Re-apply every
  // cleared record after the fold, so a rebuild never resurrects a demo
  // that `coforms seed clear` removed (DE-4, I4).
  await deleteClearedSeedProjections(client)
  await restoreOutboxDelivery(client, delivered)
  return events.length
}

/**
 * The group membership the profile cache holds (ID-5, ADR 0012): each
 * principal's groups as recorded at its last sign-in or sync, inverted to
 * group id -> member ids. It stands in for the directory when the identity
 * provider cannot be reached, such as in a dry run (DR-1).
 */
export async function groupMembersFromPrincipals(
  pool: Pool
): Promise<ReadonlyMap<string, readonly string[]>> {
  const result = await pool.query<{ id: string; groups: string[] | null }>(
    'select id, groups from principals'
  )
  const members = new Map<string, string[]>()
  for (const row of result.rows) {
    for (const group of row.groups ?? []) {
      const list = members.get(group) ?? []
      list.push(row.id)
      members.set(group, list)
    }
  }
  return members
}

/** The log that each pool read last. The log only grows, so the next read asks for what is new. */
const readLogs = new WeakMap<Pool, Log>()

/**
 * Read the append-only log, in order (I4). It is the engine's `Log`. The read
 * starts at the last event of the one before, which shows that it is the same
 * log. `takeLogTurn` makes an event visible only after every earlier one, so
 * nothing before that event is missing.
 */
export async function readLog(pool: Pool): Promise<Log> {
  const held = readLogs.get(pool) ?? []
  const last = held.at(-1)
  const read = await readEventsAfter(pool, last === undefined ? 0 : last.seq - 1)
  const same = read[0]?.seq === last?.seq && read[0]?.operationId === last?.operationId
  if (last !== undefined && same && read.length === 1) return held
  // Another log under the same pool is read from its start.
  const log =
    last === undefined ? read : same ? [...held, ...read.slice(1)] : await readEventsAfter(pool, 0)
  readLogs.set(pool, log)
  return log
}

/**
 * The log for a read that shows one instance (FM-8, I4). `readLog` never looks
 * again at what it read before, so an event that somebody edited in the
 * database would keep its old text here, and a signature over it would still
 * read as valid. This compares the events of the instance with the stored ones,
 * and reads the whole log again when one differs.
 */
export async function readLogOf(pool: Pool, instanceId: string): Promise<Log> {
  const log = await readLog(pool)
  const stored = await pool.query<Pick<EventRow, 'seq' | 'actor' | 'via' | 'payload'>>(
    `select seq, actor, via, payload from events
     where payload->>'instanceId' = $1 and seq <= $2 order by seq`,
    [instanceId, log.at(-1)?.seq ?? 0]
  )
  const same = isDeepStrictEqual(
    eventsOfInstance(log, instanceId).map((event) => [
      event.seq,
      event.actor,
      event.via,
      event.payload,
    ]),
    stored.rows.map((row) => [
      Number(row.seq),
      row.actor ?? undefined,
      row.via ?? undefined,
      row.payload,
    ])
  )
  if (same) return log
  readLogs.delete(pool)
  return readLog(pool)
}

/** The position of the newest event (I4), without a read of the log. */
export async function readHead(pool: Pool): Promise<number> {
  const result = await pool.query<{ seq: string }>(
    'select seq from events order by seq desc limit 1'
  )
  return Number(result.rows[0]?.seq ?? 0)
}

/**
 * Read the records that one seed profile created (DE-4). `liveOnly` reads the
 * records that no clear removed, which is the set that a clear removes and the
 * set that tells a second `seed demo` that a profile is already loaded.
 */
export async function readSeedRecords(
  pool: Pool,
  profile: string,
  liveOnly = false
): Promise<readonly SeedRecord[]> {
  const result = await pool.query<{
    profile: string
    kind: SeedRecordKind
    id: string
    created_at: string
    cleared_at: string | null
  }>(
    `select profile, kind, id, created_at, cleared_at
     from seed_records
     where profile = $1 ${liveOnly ? 'and cleared_at is null' : ''}
     order by created_at, kind, id`,
    [profile]
  )
  return result.rows.map(seedRecordRow)
}

/**
 * Append the operations of one seed run and mark the records it created, in
 * one transaction (DE-4, I2). A seed run is a batch: a failed append leaves
 * neither an event nor a record behind.
 *
 * `history` says that the operations are a past made up in memory (#295). The
 * messages of the past are recorded `suppressed`, so no worker ever sends one
 * (SE-1, I3), and an undo, which names its event by the position in that
 * memory, gets the `seq` that this log gave the event (S16, I4).
 */
export async function appendSeedRun(
  pool: Pool,
  operations: readonly Operation[],
  records: readonly NewSeedRecord[],
  options: {
    readonly history?: boolean
    /** What goes into the store with the run, or not at all: the files of the demo. */
    readonly beside?: (client: PoolClient) => Promise<void>
  } = {}
): Promise<SeedAppendResult> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    await takeLogTurn(client)
    const seqs: number[] = []
    for (const [index, operation] of operations.entries()) {
      const result = await appendOperationIn(
        client,
        options.history === true ? withUndoneSeq(operation, seqs) : operation,
        // Whoever follows the log reads up to the seq it hears, so the last one is enough.
        index === operations.length - 1
      )
      seqs.push(result.seq ?? 0)
    }
    if (options.history === true) {
      await client.query("update outbox set status = 'suppressed' where seq = any($1::bigint[])", [
        seqs,
      ])
    }
    for (const record of records) {
      await client.query(
        `insert into seed_records (profile, kind, id, created_at)
         values ($1, $2, $3, $4)
         on conflict (profile, kind, id) do nothing`,
        [record.profile, record.kind, record.id, record.createdAt]
      )
    }
    await options.beside?.(client)
    await client.query('commit')
    return { operations: operations.length, records: records.length }
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}

/** An undo of a made-up history with the `seq` that the log gave the event it undoes (S16, I4). */
function withUndoneSeq(operation: Operation, seqs: readonly number[]): Operation {
  if (operation.type !== EVENT_UNDONE) return operation
  const eventId = seqs[Number(operation.payload.eventId) - 1]
  if (eventId === undefined) throw new Error('seed: an undo names an event that is not appended')
  return { ...operation, payload: { ...operation.payload, eventId } }
}

/**
 * Clear one seed profile: mark every live record cleared, append one
 * `seed.cleared@1` operation and remove the seeded projections (DE-4, I4). The
 * log keeps its events; only derived rows and the Keycloak users that the
 * caller already deleted are gone. The records stay for a rebuild.
 */
export async function clearSeedRecords(
  pool: Pool,
  profile: string,
  at: number,
  actor: string
): Promise<SeedClearResult> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    await takeLogTurn(client)
    const live = await client.query<{
      profile: string
      kind: SeedRecordKind
      id: string
      created_at: string
      cleared_at: string | null
    }>(
      `select profile, kind, id, created_at, cleared_at
       from seed_records
       where profile = $1 and cleared_at is null
       order by created_at, kind, id
       for update`,
      [profile]
    )
    if (live.rows.length === 0) {
      await client.query('commit')
      return { records: [], operationId: '' }
    }
    await client.query(
      'update seed_records set cleared_at = $2 where profile = $1 and cleared_at is null',
      [profile, at]
    )
    const operation: Operation = {
      id: newOperationId(at),
      type: SEED_CLEARED_TYPE,
      at,
      actor,
      payload: { profile },
    }
    await appendOperationIn(client, operation)
    await client.query('commit')
    return { records: live.rows.map(seedRecordRow), operationId: operation.id }
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}

/** Whether a read must hide one entity because `seed clear` removed it (DE-4). */
export async function isClearedSeedRecord(
  pool: Pool,
  kind: SeedRecordKind,
  id: string
): Promise<boolean> {
  const result = await pool.query(
    'select 1 from seed_records where kind = $1 and id = $2 and cleared_at is not null limit 1',
    [kind, id]
  )
  return result.rowCount !== 0
}

/** The ids of one kind that a clear removed, so a list read can exclude them (DE-4). */
export async function clearedSeedIds(
  pool: Pool,
  kind: SeedRecordKind
): Promise<ReadonlySet<string>> {
  const result = await pool.query<{ id: string }>(
    'select id from seed_records where kind = $1 and cleared_at is not null',
    [kind]
  )
  return new Set(result.rows.map((row) => row.id))
}

/** Whether the projection holds a flow with this slug (#220, DF-1). */
export async function flowExists(pool: Pool, slug: string): Promise<boolean> {
  const result = await pool.query('select 1 from flows where slug = $1', [slug])
  return result.rowCount !== 0
}

/**
 * The flows of the installation, newest activity first (#220, DF-1, DF-2,
 * DF-4). The draft version is the version that the current draft would publish
 * as: the newest published version plus one, or 1 when nothing is published.
 * A row with no draft is not a flow that the builder can open, so the list
 * leaves it out.
 */
export async function listFlowSummaries(pool: Pool): Promise<readonly FlowSummaryRow[]> {
  const result = await pool.query<{
    slug: string
    title: string | null
    description: string | null
    category: string | null
    draft_version: number
    published_version: number | null
    updated_at: string
  }>(
    `select f.slug, f.title, f.draft_version, f.updated_at, v.version as published_version,
            coalesce(v.definition, f.draft)->>'description' as description,
            coalesce(v.definition, f.draft)->>'category' as category
     from flows f
     left join lateral (
       select version, definition from flow_versions where slug = f.slug
       order by version desc limit 1) v on true
     where f.draft is not null
     order by f.updated_at desc, f.slug asc`
  )
  return result.rows.map((row) => ({
    slug: row.slug,
    ...(row.title === null ? {} : { title: row.title }),
    ...(row.description === null ? {} : { description: row.description }),
    ...(row.category === null ? {} : { category: row.category }),
    draftVersion: Number(row.draft_version),
    ...(row.published_version === null ? {} : { publishedVersion: Number(row.published_version) }),
    updatedAt: Number(row.updated_at),
  }))
}

/**
 * Read one flow's draft and published versions from the projections (#220,
 * DF-1, DF-2). An unknown slug gives undefined. The definitions go through the
 * engine's parser, so a corrupt row fails with the engine's error.
 */
export async function readFlowProjection(
  pool: Pool,
  slug: string
): Promise<StoredFlow | undefined> {
  const result = await pool.query<{
    title: string | null
    draft: unknown
    draft_version: number
    updated_at: string
  }>('select title, draft, draft_version, updated_at from flows where slug = $1', [slug])
  const row = result.rows[0]
  if (row === undefined) return undefined
  const versions = await pool.query<{
    version: number
    content_hash: string
    definition: unknown
  }>(
    'select version, content_hash, definition from flow_versions where slug = $1 order by version',
    [slug]
  )
  return {
    flow: {
      slug,
      ...(row.draft === null || row.draft === undefined
        ? {}
        : { draft: readStoredDefinition(row.draft, `draft of ${slug}`) }),
      versions: versions.rows.map((version) => ({
        version: version.version,
        contentHash: version.content_hash,
        definition: readStoredDefinition(
          version.definition,
          `version ${version.version} of ${slug}`
        ),
      })),
    },
    ...(row.title === null ? {} : { title: row.title }),
    draftVersion: Number(row.draft_version),
    updatedAt: Number(row.updated_at),
  }
}

/**
 * The members of every team, from the `team_members` projection (AS-6, AS-4).
 * A team that the projection does not hold resolves to nobody, so the engine
 * routes its task to Unroutable (I10).
 */
export async function readTeamMembers(pool: Pool): Promise<ReadonlyMap<string, readonly string[]>> {
  const result = await pool.query<{ team_slug: string; principal: string }>(
    'select team_slug, principal from team_members order by team_slug, principal'
  )
  const members = new Map<string, string[]>()
  for (const row of result.rows) {
    const held = members.get(row.team_slug)
    if (held === undefined) members.set(row.team_slug, [row.principal])
    else held.push(row.principal)
  }
  return members
}

/** The people whose inbox an event of a submission may change (VT-1): its starter, and who it goes or went to. */
export async function readConcerned(
  pool: Pool,
  event: { readonly payload: Readonly<Record<string, unknown>> }
): Promise<readonly string[]> {
  const { instanceId, person, standIn, absence } = event.payload
  if (typeof absence === 'string') {
    return [person, standIn].filter((one): one is string => typeof one === 'string')
  }
  if (typeof instanceId !== 'string') return []
  const { rows } = await pool.query<{ person: string | null }>(
    `select starter as person from instances where id = $1
     union select holder from tasks where instance_id = $1
     union select member from tasks t,
       jsonb_array_elements(t.assignees) a,
       jsonb_array_elements_text(a->'members') member
     where t.instance_id = $1`,
    [instanceId]
  )
  const people = rows.flatMap((row) => (row.person === null ? [] : [row.person]))
  // The inbox of whoever stands in for one of them changes too (AS-8).
  const standIns = await pool.query<{ stand_in: string }>(
    `select distinct stand_in from absences
     where person = any($1::text[]) and starts_at <= $2 and ends_at > $2`,
    [people, Date.now()]
  )
  return [...people, ...standIns.rows.map((row) => row.stand_in)]
}

/**
 * Read the candidate rows of one inbox tab (VT-1, VT-2, S14, AS-2, AC-5). The
 * filter is the authorization of the tab: `my` reads the tasks the principal
 * holds, `available` reads the unclaimed tasks whose current step names the
 * principal as an assignee, and `started` reads the open instances the
 * principal started. All three read the current step of an open instance, so a
 * completed, withdrawn or cancelled instance is absent. The API authorizes
 * each row through the engine again (I8).
 */
export async function readInboxRows(
  pool: Pool,
  tab: InboxTab,
  actor: string
): Promise<readonly InboxRow[]> {
  const lastActivity = `coalesce(
    (select max(e.at) from events e
     where e.payload->>'instanceId' = i.id and e.type not like 'task.prepared%'),
    0
  )`
  const open = `i.current_step is not null and i.done = false
    and i.status in ('waiting', 'in-progress')`
  // A draft shows only to its starter, in Started by me (ADR 0014, VT-4).
  const openOrDraft = `i.current_step is not null and i.done = false
    and i.status in ('draft', 'waiting', 'in-progress')`
  let query: string
  let values: string[]
  // The due time of the current task, from the escalation timer that the step
  // scheduled (VT-1, VT-2, SE-4): the instance and step scope it, so another
  // instance's timer never leaks. The newest deadline wins after a close and
  // an undo reschedules the task.
  // A step with parts is due when the first part that waits is (WF-6): of the
  // reader's own parts in their tabs, and of any part for the starter.
  const dueAt = `coalesce(
    (select min((part->>'dueAt')::bigint)
     from jsonb_array_elements(t.completion->'parts') part
     where part->>'state' = 'waiting'${tab === 'started' ? '' : " and part->'pending' ? $1"}),
    (select max(tm.fire_at) from timers tm
     where tm.instance_id = i.id
       and tm.step = coalesce(t.step, i.current_step)
       and tm.kind = 'escalation'))`
  if (tab === 'available') {
    query = `select t.instance_id, i.flow_slug, t.step, t.state as task_state,
                    i.status as instance_status, t.holder,
                    ${dueAt} as due_at,
                    (t.completion->>'required')::int as required,
                    (t.completion->>'approvals')::int as approvals,
                    ${lastActivity} as last_activity_at
             from tasks t
             join instances i on i.id = t.instance_id
             where t.state = 'available'
               and t.holder is null
               and t.completion is null
               and i.current_step = t.step
               and ${open}
               and exists (
                 select 1 from jsonb_array_elements(t.assignees) as a
                 where a->>'step' = t.step and a->'members' ? $1
               )
             order by last_activity_at desc, t.instance_id asc`
    values = [actor]
  } else if (tab === 'started') {
    query = `select i.id as instance_id, i.flow_slug, i.current_step as step,
                    t.state as task_state, i.status as instance_status, t.holder,
                    ${dueAt} as due_at,
                    (t.completion->>'required')::int as required,
                    (t.completion->>'approvals')::int as approvals,
                    ${lastActivity} as last_activity_at
             from instances i
             left join tasks t on t.instance_id = i.id and t.step = i.current_step
             where i.starter = $1
               and ${openOrDraft}
             order by last_activity_at desc, i.id asc`
    values = [actor]
  } else {
    // A task the principal holds, or a group step that waits for their decision (AS-7).
    query = `select t.instance_id, i.flow_slug, t.step, t.state as task_state,
                    i.status as instance_status, t.holder,
                    ${dueAt} as due_at,
                    (t.completion->>'required')::int as required,
                    (t.completion->>'approvals')::int as approvals,
                    ${lastActivity} as last_activity_at
             from tasks t
             join instances i on i.id = t.instance_id
             where (t.holder = $1 or t.completion->'pending' ? $1)
               and i.current_step = t.step
               and ${open}
             order by last_activity_at desc, t.instance_id asc`
    values = [actor]
  }
  const result = await pool.query<{
    instance_id: string
    flow_slug: string
    step: string
    task_state: string | null
    instance_status: string
    holder: string | null
    due_at: string | null
    required: number | null
    approvals: number | null
    last_activity_at: string
  }>(query, values)
  return result.rows.map((row) => ({
    instanceId: row.instance_id,
    flowSlug: row.flow_slug,
    step: row.step,
    taskState: row.task_state,
    instanceStatus: row.instance_status,
    holder: row.holder,
    dueAt: row.due_at === null ? null : Number(row.due_at),
    required: row.required ?? null,
    approvals: row.approvals ?? null,
    lastActivityAt: Number(row.last_activity_at),
  }))
}

/** The open task of every submission that is under way, without its values (AS-2, AS-7). */
export async function readOpenTasks(
  pool: Pool
): Promise<readonly (OpenTask & { readonly instanceId: string; readonly step: string })[]> {
  const result = await pool.query<{
    instance_id: string
    step: string
    holder: string | null
    assignees: readonly Assignee[]
    pending: readonly string[] | null
  }>(
    `select t.instance_id, t.step, t.holder, t.assignees, t.completion->'pending' as pending
     from tasks t join instances i on i.id = t.instance_id and i.current_step = t.step
     where i.submitted and not i.done and i.withdrawal is null
       and i.id not in (
         select id from seed_records where kind = 'instance' and cleared_at is not null
       )`
  )
  return result.rows.map((row) => ({
    instanceId: row.instance_id,
    step: row.step,
    assignees: row.assignees,
    ...(row.holder === null ? {} : { holder: row.holder }),
    ...(row.pending === null ? {} : { pending: row.pending }),
  }))
}

/** One open task in the Unroutable queue (I10, AS-5), as the queue view returns it. */
export type UnroutableRow = {
  readonly instanceId: string
  readonly flowSlug: string
  readonly step: string
  readonly lastActivityAt: number
}

/**
 * Read the open tasks that the Unroutable queue holds (I10, AS-5). The task
 * projection records `queue:unroutable` when every target resolved to nobody,
 * and a task leaves the queue when it is claimed, completed or closed. The
 * caller authorizes each row against the flow owner's scope (I8).
 */
export async function readUnroutableRows(pool: Pool): Promise<readonly UnroutableRow[]> {
  const result = await pool.query<{
    instance_id: string
    flow_slug: string
    step: string
    last_activity_at: string
  }>(
    `select t.instance_id, i.flow_slug, t.step,
            coalesce((select max(e.at) from events e
                      where e.payload->>'instanceId' = i.id
                        and e.type not like 'task.prepared%'), 0) as last_activity_at
     from tasks t
     join instances i on i.id = t.instance_id
     where t.queue = $1
       and i.current_step = t.step
       and i.done = false
       and i.status in ('waiting', 'in-progress')
     order by last_activity_at desc, t.instance_id asc`,
    [UNROUTABLE_QUEUE]
  )
  return result.rows.map((row) => ({
    instanceId: row.instance_id,
    flowSlug: row.flow_slug,
    step: row.step,
    lastActivityAt: Number(row.last_activity_at),
  }))
}

/** The round of a group step as its task row holds it (AS-7). A row from before AS-8 has no `decided`. */
export type TaskRound = {
  readonly pending: readonly string[]
  readonly deciders: readonly string[]
  readonly decided?: readonly string[]
  /** Where each part of the step stands (WF-6). */
  readonly parts?: readonly PartState[]
}

/** The events by which somebody decided on a step for a person who was away (AS-8). */
export const STOOD_IN_TYPES = [STEP_COMPLETED, STEP_DECIDED, STEP_SENT_BACK]

/** The steps that one person decided for others, by request, without what was undone (AS-8, ADR 0021). */
async function readStoodIn(
  pool: Pool,
  standIn: string
): Promise<ReadonlyMap<string, readonly { readonly standIn: string; readonly step: string }[]>> {
  const { rows } = await pool.query<{ id: string; step: string }>(
    `select e.payload->>'instanceId' as id, coalesce(e.payload->>'step', e.payload->>'from') as step
     from events e
     where e.actor = $1 and e.payload ? 'standsFor' and e.type = any($2::text[])
       and not exists (select 1 from events u
         where u.type = $3 and u.payload->>'eventId' = e.seq::text)`,
    [standIn, STOOD_IN_TYPES, EVENT_UNDONE]
  )
  const stood = new Map<string, { standIn: string; step: string }[]>()
  for (const { id, step } of rows) stood.set(id, [...(stood.get(id) ?? []), { standIn, step }])
  return stood
}

/** One flow version that an instance runs on (DF-2), as the board reads it (#292). */
export type BoardVersion = {
  readonly version: number
  readonly title?: string
  readonly definition: FlowDefinition
}

/**
 * The instances that the board may show, from the projections (#292, VT-7): of
 * one flow or of all, without their form values and without another person's
 * draft (VT-4). A cleared demo record is absent (DE-4). The engine authorizes
 * each one (I8).
 */
export async function readBoardInstances(
  pool: Pool,
  actor: string,
  flow?: string
): Promise<readonly BoardInstance[]> {
  // Three plain reads that meet here, not one join: a join over two grouped
  // reads falls to a nested loop when the planner's counts are stale.
  const [result, tasks, moves, stood] = await Promise.all([
    pool.query<{
      id: string
      flow_slug: string
      definition_version: string
      current_step: string | null
      starter: string | null
      holder: string | null
      submitted: boolean
      done: boolean
      queue: string | null
      revisions: Record<string, number>
      withdrawal: 'withdrawn' | 'cancelled' | null
      previous_step: string | null
      closed_at: string | null
      result: string | null
      number: number | null
    }>(
      `select id, flow_slug, definition_version, current_step, starter, holder, submitted, done,
              queue, revisions, withdrawal, previous_step, closed_at, result, n.number
       from instances left join request_numbers n on n.instance_id = id
       where (status <> 'draft' or starter = $1)
         and ($2::text is null or flow_slug = $2)
         and id not in (
           select id from seed_records where kind = 'instance' and cleared_at is not null
         )
       order by id`,
      [actor, flow ?? null]
    ),
    pool.query<{
      instance_id: string
      step: string
      assignees: readonly Assignee[]
      round: TaskRound | null
    }>('select instance_id, step, assignees, completion as round from tasks'),
    pool.query<{
      id: string
      submitted_at: string | null
      moved_at: string | null
      updated_at: string
    }>(
      `select payload->>'instanceId' as id,
              min(at) filter (where type = $1) as submitted_at,
              max(at) filter (where type in ($1, $2)) as moved_at,
              max(at) filter (
                where type not like 'comment.%' and type not like 'task.prepared%'
              ) as updated_at
       from events
       where payload->>'instanceId' is not null
       group by 1`,
      [INSTANCE_SUBMITTED, STEP_COMPLETED]
    ),
    readStoodIn(pool, actor),
  ])
  const assigned = new Map<string, Assignee[]>()
  const rounds = new Map<string, TaskRound>()
  for (const task of tasks.rows) {
    if (task.round !== null) rounds.set(`${task.instance_id} ${task.step}`, task.round)
    const held = assigned.get(task.instance_id)
    if (held === undefined) assigned.set(task.instance_id, [...task.assignees])
    else held.push(...task.assignees)
  }
  const moved = new Map(moves.rows.map((row) => [row.id, row]))
  return result.rows.map((row) => {
    const times = moved.get(row.id)
    const submittedAt = times?.submitted_at ?? null
    const endedAt = row.withdrawal !== null ? row.closed_at : row.done ? times?.moved_at : null
    const round = rounds.get(`${row.id} ${row.current_step}`)
    return {
      instanceId: row.id,
      ...(round === undefined
        ? {}
        : { pending: round.pending, deciders: round.deciders, decided: round.decided ?? [] }),
      ...(round?.parts === undefined ? {} : { openParts: round.parts }),
      ...(stood.has(row.id) ? { stoodIn: stood.get(row.id) } : {}),
      ...(row.number === null ? {} : { number: `REQ-${row.number}` }),
      flow: row.flow_slug,
      definitionVersion: row.definition_version,
      connectorCalls: [],
      assignees: assigned.get(row.id) ?? [],
      submitted: row.submitted,
      done: row.done,
      ...(row.result === null ? {} : { result: row.result }),
      revisions: row.revisions,
      ...(row.starter === null ? {} : { starter: row.starter }),
      ...(row.current_step === null ? {} : { currentStep: row.current_step }),
      ...(row.holder === null ? {} : { holder: row.holder }),
      ...(row.queue === null ? {} : { queue: row.queue }),
      ...(row.withdrawal === null ? {} : { withdrawal: row.withdrawal }),
      ...(row.previous_step === null ? {} : { previousStep: row.previous_step }),
      // A draft that a step sent back was submitted once; the draft says so to
      // its starter, the only one who reads it.
      ...(submittedAt === null ? {} : { submittedAt: Number(submittedAt) }),
      ...(endedAt === null || endedAt === undefined ? {} : { endedAt: Number(endedAt) }),
      ...(times === undefined ? {} : { updatedAt: Number(times.updated_at) }),
    }
  })
}

/**
 * The events of some instances, keyed by instance and in log order (#292, I4),
 * without the form values and the outbox entries, which the board never shows.
 */
export async function readInstanceEvents(
  pool: Pool,
  ids: readonly string[]
): Promise<ReadonlyMap<string, readonly Event[]>> {
  const events = new Map<string, Event[]>()
  if (ids.length === 0) return events
  const result = await pool.query<EventRow>(
    `select seq, operation_id, type, at, received_at, actor, via,
            payload - array['values', 'outbox', 'assignees'] as payload
     from events
     where payload->>'instanceId' = any($1::text[]) and type <> $2
     order by seq`,
    [ids, DRAFT_EDITED]
  )
  for (const row of result.rows) {
    const id = String(row.payload.instanceId)
    const held = events.get(id) ?? []
    held.push(eventOf(row))
    events.set(id, held)
  }
  return events
}

/** The form values of some instances (VT-9, FM-7). The caller restricts them to what the reader may see (I8). */
export async function readInstanceValues(
  pool: Pool,
  ids: readonly string[]
): Promise<ReadonlyMap<string, Readonly<Record<string, JsonValue>>>> {
  const result = await pool.query<{ id: string; values: Record<string, JsonValue> }>(
    'select id, values from instances where id = any($1::text[])',
    [ids]
  )
  return new Map(result.rows.map((row) => [row.id, row.values]))
}

/** The published versions with these content hashes, keyed by flow and hash (#292, DF-2). */
export async function readBoardVersions(
  pool: Pool,
  hashes: readonly string[]
): Promise<ReadonlyMap<string, BoardVersion>> {
  if (hashes.length === 0) return new Map()
  const result = await pool.query<{
    slug: string
    version: number
    content_hash: string
    definition: unknown
    title: string | null
  }>(
    `select v.slug, v.version, v.content_hash, v.definition, f.title
     from flow_versions v left join flows f on f.slug = v.slug
     where v.content_hash = any($1::text[])
     order by v.version`,
    [hashes]
  )
  return new Map(
    result.rows.map((row) => [
      boardVersionKey(row.slug, row.content_hash),
      {
        version: Number(row.version),
        ...(row.title === null ? {} : { title: row.title }),
        definition: readStoredDefinition(row.definition, `version ${row.version} of ${row.slug}`),
      },
    ])
  )
}

/** The newest published version of a flow (#292, DF-2), or undefined when it has none. */
export async function readNewestVersion(
  pool: Pool,
  slug: string
): Promise<BoardVersion | undefined> {
  const result = await pool.query<{ version: number; definition: unknown; title: string | null }>(
    `select v.version, v.definition, f.title
     from flow_versions v left join flows f on f.slug = v.slug
     where v.slug = $1 order by v.version desc limit 1`,
    [slug]
  )
  const row = result.rows[0]
  if (row === undefined) return undefined
  return {
    version: Number(row.version),
    ...(row.title === null ? {} : { title: row.title }),
    definition: readStoredDefinition(row.definition, `version ${row.version} of ${slug}`),
  }
}

/** The key of one version in `readBoardVersions`: two flows may publish the same definition. */
export function boardVersionKey(slug: string, hash: string): string {
  return `${slug} ${hash}`
}

/** The events of some types, in log order (#292): the grants and the teams without the rest of the log. */
export async function readEventsOfTypes(
  pool: Pick<Pool, 'query'>,
  types: readonly string[]
): Promise<readonly Event[]> {
  const result = await pool.query<EventRow>(
    `select seq, operation_id, type, at, received_at, actor, via, payload from events
     where type = any($1::text[]) order by seq`,
    [types]
  )
  return result.rows.map(eventOf)
}

/** The names the profile cache holds for some principals (#292, ID-4). */
export async function readDisplayNames(
  pool: Pool,
  ids: readonly string[]
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map()
  const result = await pool.query<{ id: string; display_name: string }>(
    `select id, display_name from principals where id = any($1::text[]) and display_name <> ''`,
    [ids]
  )
  return new Map(result.rows.map((row) => [row.id, row.display_name]))
}

/**
 * The grants that apply to one principal (AC-1, I8): its own, those of the
 * directory groups on its profile, and those of the teams that hold it or one
 * of those groups. It is the set that `grantsFor` (intents.ts) gives a write,
 * so a read and a write never disagree about a grant to a group or a team.
 */
export async function grantsOfPrincipal(pool: Pool, principal: string): Promise<readonly Grant[]> {
  const result = await pool.query<{ principal: string; resource: string; scopes: string[] }>(
    `with self as (
       select $1::text as id
     ), held as (
       select id from self
       union select unnest(array[g, 'group:' || g])
       from self join principals p on p.id = self.id
         cross join jsonb_array_elements_text(p.groups) as g
     ), teamed as (
       select id from held
       union select unnest(array[m.team_slug, 'team:' || m.team_slug])
       from team_members m join held on held.id = m.principal
     )
     select principal, resource, scopes from grants
     where principal in (select id from teamed)
     order by seq, principal`,
    [principal]
  )
  return result.rows.map((row) => ({
    principal: row.principal,
    resource: row.resource,
    scopes: row.scopes,
  }))
}

/** The grants with which a request reads (AC-1): those of the person, on the forms of the key if it has one. */
export async function grantsOfCaller(pool: Pool, caller: Principal): Promise<readonly Grant[]> {
  const grants = await grantsOfPrincipal(pool, caller.id)
  return caller.agent === undefined ? grants : narrowGrants(grants, caller.agent)
}

/**
 * The grants on one flow and its steps, in log order (#232, AC-1, AC-2): the
 * flow-level grants and the grants whose resource is a step under the flow.
 * The prefix match is exact, so a slug with a wildcard character reads only
 * its own grants. The read is a projection of the log (I4).
 */
export async function grantsOfFlow(pool: Pool, slug: string): Promise<readonly Grant[]> {
  const resource = `flow:${slug}`
  const result = await pool.query<{ principal: string; resource: string; scopes: string[] }>(
    `select principal, resource, scopes from grants
     where resource = $1 or left(resource, length($1) + 6) = $1 || '/step:'
     order by seq`,
    [resource]
  )
  return result.rows.map((row) => ({
    principal: row.principal,
    resource: row.resource,
    scopes: row.scopes,
  }))
}

/** Whether the projection already holds one grant, so `init` stays idempotent. */
export async function hasGrant(pool: Pool, grant: Grant): Promise<boolean> {
  const result = await pool.query(
    'select 1 from grants where principal = $1 and resource = $2 and scopes = $3::text[]',
    [grant.principal, grant.resource, grant.scopes]
  )
  return result.rowCount !== 0
}

/**
 * Cache one directory profile and record the change on the log, so a rebuild
 * derives the cache (I4, ADR 0012). An unchanged profile writes no event.
 */
export async function upsertPrincipal(pool: Pool, principal: Principal): Promise<void> {
  const existing = await principalById(pool, principal.id)
  // A directory lists the groups in any order, and another order is no change of the person.
  const groupsOf = (one: Principal): string => JSON.stringify([...one.groups].sort())
  if (
    existing !== undefined &&
    existing.displayName === principal.displayName &&
    existing.email === principal.email &&
    groupsOf(existing) === groupsOf(principal)
  ) {
    return
  }
  const at = Date.now()
  await appendOperation(pool, {
    id: newOperationId(at),
    type: PRINCIPAL_UPDATED_TYPE,
    at,
    actor: principal.id,
    payload: {
      id: principal.id,
      displayName: principal.displayName,
      ...(principal.email === undefined ? {} : { email: principal.email }),
      groups: principal.groups,
    },
  })
}

/** Every cached profile, in id order (ID-5, #267): the accounts the directory synchronization visits. */
export async function listPrincipals(pool: Pool): Promise<readonly Principal[]> {
  const result = await pool.query<{
    id: string
    display_name: string
    email: string | null
    groups: string[]
  }>('select id, display_name, email, groups from principals order by id')
  return result.rows.map((row) => ({
    id: row.id,
    displayName: row.display_name,
    ...(row.email === null ? {} : { email: row.email }),
    groups: row.groups ?? [],
  }))
}

/**
 * The ids of the instances whose open task one principal holds, or whose open
 * group step they decide on (ID-5, AS-7, #267), from the projections, in id
 * order. A deprovision takes the person out of each through the engine, which
 * reads the instance back from the log.
 */
export async function instancesHeldBy(pool: Pool, principal: string): Promise<readonly string[]> {
  const result = await pool.query<{ id: string }>(
    `select i.id from instances i
     where i.holder = $1
        or exists (select 1 from tasks t
                   where t.instance_id = i.id and t.step = i.current_step
                     and t.completion->'deciders' ? $1)
     order by i.id`,
    [principal]
  )
  return result.rows.map((row) => row.id)
}

/** The cached profile of one principal, or undefined. */
export async function principalById(pool: Pool, id: string): Promise<Principal | undefined> {
  const result = await pool.query<{
    id: string
    display_name: string
    email: string | null
    groups: string[]
  }>('select id, display_name, email, groups from principals where id = $1', [id])
  const row = result.rows[0]
  if (row === undefined) return undefined
  return {
    id: row.id,
    displayName: row.display_name,
    ...(row.email === null ? {} : { email: row.email }),
    groups: row.groups ?? [],
  }
}

/**
 * Create or reuse the session row for a bearer token. The row is keyed by the
 * token hash, so two requests with one token share the session (ADR 0012), and
 * its absolute expiry is the token's expiry.
 */
export async function upsertBearerSession(
  pool: Pool,
  input: {
    readonly principalId: string
    readonly tokenHash: string
    readonly expiresAt: number
    readonly at: number
  }
): Promise<SessionRow> {
  const result = await pool.query<SessionRecord>(
    `insert into sessions (id, principal_id, token_hash, csrf_token, created_at, expires_at, last_seen_at)
     values ($1, $2, $3, $4, $5, $6, $5)
     on conflict (token_hash) do update
       set principal_id = excluded.principal_id,
           expires_at = excluded.expires_at,
           last_seen_at = excluded.last_seen_at
     returning id, principal_id, csrf_token, created_at, expires_at, last_seen_at, revoked_at, refresh_token`,
    [newStateId(16), input.principalId, input.tokenHash, newCsrfToken(), input.at, input.expiresAt]
  )
  return sessionRow(result.rows[0])
}

/** Create one browser session after the callback exchanged the code (ADR 0012). */
export async function createBrowserSession(
  pool: Pool,
  input: {
    readonly principalId: string
    readonly at: number
    readonly expiresAt: number
    readonly refreshToken?: string
  }
): Promise<SessionRow> {
  const result = await pool.query<SessionRecord>(
    `insert into sessions (id, principal_id, csrf_token, created_at, expires_at, last_seen_at, refresh_token)
     values ($1, $2, $3, $4, $5, $4, $6)
     returning id, principal_id, csrf_token, created_at, expires_at, last_seen_at, revoked_at, refresh_token`,
    [
      newStateId(32),
      input.principalId,
      newCsrfToken(),
      input.at,
      input.expiresAt,
      input.refreshToken ?? null,
    ]
  )
  return sessionRow(result.rows[0])
}

/** Read one session by its opaque id, revoked or not. */
export async function sessionById(pool: Pool, id: string): Promise<SessionRow | undefined> {
  const result = await pool.query<SessionRecord>(
    `select id, principal_id, csrf_token, created_at, expires_at, last_seen_at, revoked_at, refresh_token
     from sessions where id = $1`,
    [id]
  )
  return result.rows[0] === undefined ? undefined : sessionRow(result.rows[0])
}

/** Record that a session was used, for the idle timeout (ADR 0012). */
export async function touchSession(pool: Pool, id: string, at: number): Promise<void> {
  await pool.query('update sessions set last_seen_at = $2 where id = $1', [id, at])
}

/** Revoke one session row, so its cookie stops authenticating at once (ID-5). */
export async function revokeSession(
  pool: Pool,
  id: string,
  at: number
): Promise<SessionRow | undefined> {
  const result = await pool.query<SessionRecord>(
    `update sessions set revoked_at = $2
     where id = $1 and revoked_at is null
     returning id, principal_id, csrf_token, created_at, expires_at, last_seen_at, revoked_at, refresh_token`,
    [id, at]
  )
  return result.rows[0] === undefined ? undefined : sessionRow(result.rows[0])
}

/** Revoke every session of one principal, so a deprovision signs the person out (ID-5). */
export async function revokeSessionsOfPrincipal(
  pool: Pool,
  principalId: string,
  at: number
): Promise<void> {
  await pool.query(
    'update sessions set revoked_at = $2 where principal_id = $1 and revoked_at is null',
    [principalId, at]
  )
}

/** Store the state, verifier and return path of one sign-in attempt (ADR 0012). */
export async function createOidcAttempt(
  pool: Pool,
  input: {
    readonly state: string
    readonly codeVerifier: string
    readonly returnTo: string
    readonly at: number
    readonly expiresAt: number
  }
): Promise<void> {
  await pool.query(
    `insert into oidc_attempts (state, code_verifier, return_to, created_at, expires_at)
     values ($1, $2, $3, $4, $5)`,
    [input.state, input.codeVerifier, input.returnTo, input.at, input.expiresAt]
  )
}

/** Take one sign-in attempt. It is single-use, so a replayed state is refused. */
export async function takeOidcAttempt(
  pool: Pool,
  state: string
): Promise<{ readonly codeVerifier: string; readonly returnTo: string } | undefined> {
  const result = await pool.query<{
    code_verifier: string
    return_to: string
    expires_at: string
  }>(
    `delete from oidc_attempts where state = $1
     returning code_verifier, return_to, expires_at`,
    [state]
  )
  const row = result.rows[0]
  if (row === undefined) return undefined
  if (Number(row.expires_at) <= Date.now()) return undefined
  return { codeVerifier: row.code_verifier, returnTo: row.return_to }
}

/**
 * The delivery columns of one outbox row, saved across a rebuild (I3, SE-1).
 * The log is the audit; the status is operational state and is not derived
 * from it.
 */
type OutboxDelivery = {
  readonly id: string
  readonly status: string
  readonly attempts: number
  readonly nextAttemptAt: number
  readonly lastError: string | null
  readonly sentAt: number | null
  readonly deliveredAt: number | null
}

/** Read the delivery state of every outbox row before a rebuild truncates it (I3). */
async function readOutboxDelivery(client: PoolClient): Promise<readonly OutboxDelivery[]> {
  const result = await client.query<{
    id: string
    status: string
    attempts: number
    next_attempt_at: string
    last_error: string | null
    sent_at: string | null
    delivered_at: string | null
  }>('select id, status, attempts, next_attempt_at, last_error, sent_at, delivered_at from outbox')
  return result.rows.map((row) => ({
    id: row.id,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: Number(row.next_attempt_at),
    lastError: row.last_error,
    sentAt: row.sent_at === null ? null : Number(row.sent_at),
    deliveredAt: row.delivered_at === null ? null : Number(row.delivered_at),
  }))
}

/**
 * Restore the delivery state that a rebuild saved (I3, SE-1). A row that was
 * `sending` when the rebuild started is a claim that no surviving worker
 * holds, so it returns to `queued`; a `sent` or `failed` row keeps its status,
 * attempt count, backoff and last error.
 */
async function restoreOutboxDelivery(
  client: PoolClient,
  delivery: readonly OutboxDelivery[]
): Promise<void> {
  // One statement for all: a round trip for each row takes longer than the fold.
  await client.query(
    `update outbox set status = saved.status, attempts = saved.attempts,
                       next_attempt_at = saved.next_attempt_at, last_error = saved.last_error,
                       sent_at = saved.sent_at, delivered_at = saved.delivered_at
     from unnest($1::text[], $2::text[], $3::int[], $4::bigint[], $5::text[], $6::bigint[], $7::bigint[])
       as saved (id, status, attempts, next_attempt_at, last_error, sent_at, delivered_at)
     where outbox.id = saved.id`,
    [
      delivery.map((row) => row.id),
      delivery.map((row) => (row.status === 'sending' ? 'queued' : row.status)),
      delivery.map((row) => row.attempts),
      delivery.map((row) => row.nextAttemptAt),
      delivery.map((row) => row.lastError),
      delivery.map((row) => row.sentAt),
      delivery.map((row) => row.deliveredAt),
    ]
  )
}

/**
 * Update the projections that one event feeds. A type this slice does not read
 * projects nothing. Every event that carries an `outbox` entry projects one
 * outbox row in the same transaction (I2, I4).
 */
async function projectEvent(client: PoolClient, event: Event): Promise<void> {
  await projectRows(client, event)
  if (ROUND_TYPES.has(event.type)) await projectRound(client, event)
}

/** The events that can open, change or restore the round of a group step (AS-7). */
const ROUND_TYPES: ReadonlySet<string> = new Set([
  INSTANCE_SUBMITTED,
  STEP_COMPLETED,
  STEP_SENT_BACK,
  STEP_DECIDED,
  DECIDER_REMOVED,
  TASK_REASSIGNED,
  TIMER_FIRED,
  INSTANCE_UNDONE,
  EVENT_UNDONE,
])

/**
 * Project the open round of a group step (AS-7, I4). The engine folds it from
 * the instance's own events, so the row, a read and a rebuild agree. Nothing
 * happens when the current step takes one person.
 */
async function projectRound(client: PoolClient, event: Event): Promise<void> {
  const instanceId = event.payload.instanceId
  if (typeof instanceId !== 'string') return
  const current = await client.query<{ current_step: string | null; hash: string }>(
    'select current_step, definition_version as hash from instances where id = $1',
    [instanceId]
  )
  const [row] = current.rows
  const step = row?.current_step
  if (row === undefined || step === null || step === undefined) return
  if (groupCompletionOf(await stepOfVersion(client, row.hash, step)) === undefined) return
  const log = await readInstanceLog(client, instanceId, event.seq)
  const instance = instanceOf(log, instanceId)
  const round = instance === undefined ? undefined : currentRound(instance)
  if (instance === undefined || round === undefined) return
  await client.query(
    `update instances set holder = null, status = $2, queue = $3, version = $4, seq = $5
     where id = $1`,
    [instanceId, instanceStatus(instance), instance.queue ?? null, instance.version ?? 0, event.seq]
  )
  const parts = await projectParts(client, event, log, instance, round)
  await client.query(
    `update tasks
     set holder = null, state = $3, assignees = $4::jsonb, queue = $5, completion = $6::jsonb,
         last_activity_at = case when $7 then last_activity_at else $8 end, seq = $9
     where instance_id = $1 and step = $2`,
    [
      instanceId,
      step,
      round.decisions.length === 0 ? 'available' : 'opened',
      JSON.stringify(instance.assignees.filter((assignee) => assignee.step === step)),
      instance.queue ?? null,
      JSON.stringify({
        required: requiredOf(round),
        approvals: approvalsOf(round),
        deciders: round.deciders,
        pending: pendingOf(round),
        decided: round.decisions.map((decision) => decision.actor),
        ...(parts === undefined ? {} : { parts }),
      }),
      event.type === TIMER_FIRED,
      event.at,
      event.seq,
    ]
  )
}

/**
 * The parts of an open round for the task row (WF-6, I4): where each one
 * stands, who may decide on it and when it is due, so that a list and an email
 * read them without the log. The timers of the parts follow the same round
 * (SE-5, I2). Undefined on a step without parts.
 */
async function projectParts(
  client: PoolClient,
  event: Event,
  log: readonly Event[],
  instance: ProjectedInstance,
  round: GroupRound
): Promise<readonly unknown[] | undefined> {
  const definition = publishedByHash(log, instance.definitionVersion)?.definition
  const step = definition?.steps.find(({ key }) => key === instance.currentStep)
  if (definition === undefined || step?.parts === undefined) return undefined
  const states = partStates(round)
  const waiting = states.flatMap(({ key, state }) => (state === 'waiting' ? [key] : []))
  const { instanceId } = instance
  const undone =
    event.type === EVENT_UNDONE ? log.find(({ seq }) => seq === event.payload.eventId) : undefined
  const stays = undone === undefined ? STAYS_AT_STEP.has(event.type) : undone.type === STEP_DECIDED
  if (stays) {
    const entered = standingEvents(log).findLast(
      ({ type, payload }) =>
        (type === STEP_SENT_BACK ? payload.to : payload.currentStep) === step.key
    )
    await settlePartTimers(client, {
      instanceId,
      step,
      waiting,
      ...(typeof undone?.payload.part === 'string' ? { reopened: undone.payload.part } : {}),
      since: entered?.seq ?? 0,
      at: event.at,
      seq: event.seq,
    })
  } else {
    await scheduleStepTimers(client, {
      instanceId,
      step,
      since: event.at,
      seq: event.seq,
      parts: waiting,
    })
  }
  const tracked = trackerOf(instance, definition, log).find(({ key }) => key === step.key)
  return states.map((state) => {
    const { deciders = [] } = round.parts?.find(({ key }) => key === state.key) ?? {}
    const dueAt = tracked?.parts?.find(({ key }) => key === state.key)?.dueAt
    return { ...state, deciders, ...(dueAt === undefined ? {} : { dueAt }) }
  })
}

/**
 * The events of a round that leave the instance at its step; any other one
 * enters it (SE-5). The undo of anything but a decision projects the instance
 * again, which schedules its timers anew.
 */
const STAYS_AT_STEP: ReadonlySet<string> = new Set([
  STEP_DECIDED,
  DECIDER_REMOVED,
  TASK_REASSIGNED,
  TIMER_FIRED,
])

/** The events that the engine folds one instance from (I4): its own, the publications and the teams. */
async function readInstanceLog(
  client: PoolClient,
  instanceId: string,
  upTo: number
): Promise<readonly Event[]> {
  const result = await client.query<EventRow>(
    `select seq, operation_id, type, at, received_at, actor, via, payload from events
     where seq <= $1 and (payload->>'instanceId' = $2 or type = any($3::text[]))
     order by seq`,
    [upTo, instanceId, [DEFINITION_PUBLISHED, TEAM_CHANGE_TYPE]]
  )
  return result.rows.map(eventOf)
}

/** Project the rows that one event type changes; projectRound corrects them for a group step. */
async function projectRows(client: PoolClient, event: Event): Promise<void> {
  await projectOutbox(client, event)
  if (event.type === DEFINITION_CHANGED) {
    const change = readDefinitionChange(event)
    const draftVersion = await nextDraftVersion(client, change.flow)
    await client.query(
      `insert into flows (slug, draft, draft_hash, draft_version, updated_at, seq)
       values ($1, $2::jsonb, $3, $4, $5, $6)
       on conflict (slug) do update
         set draft = excluded.draft,
             draft_hash = excluded.draft_hash,
             draft_version = excluded.draft_version,
             updated_at = greatest(flows.updated_at, excluded.updated_at),
             seq = excluded.seq`,
      [
        change.flow,
        JSON.stringify(change.definition),
        contentHash(change.definition),
        draftVersion,
        event.at,
        event.seq,
      ]
    )
    return
  }
  if (event.type === DEFINITION_PUBLISHED) {
    const publication = readPublication(event)
    await client.query(
      `insert into flow_versions (slug, version, content_hash, definition, published_at, seq)
       values ($1, $2, $3, $4::jsonb, $5, $6)
       on conflict (slug, version) do nothing`,
      [
        publication.slug,
        publication.version,
        publication.contentHash,
        JSON.stringify(publication.definition),
        event.at,
        event.seq,
      ]
    )
    const draftVersion = await nextDraftVersion(client, publication.slug)
    await client.query(
      `insert into flows (slug, draft_version, updated_at, seq)
       values ($1, $2, $3, $4)
       on conflict (slug) do update
         set draft_version = excluded.draft_version,
             updated_at = greatest(flows.updated_at, excluded.updated_at),
             seq = excluded.seq`,
      [publication.slug, draftVersion, event.at, event.seq]
    )
    return
  }
  if (event.type === FLOW_TITLE) {
    const change = readTitleChange(event)
    await client.query(
      `update flows
       set title = $2, updated_at = greatest(updated_at, $3), seq = $4
       where slug = $1`,
      [change.flow, change.title, event.at, event.seq]
    )
    return
  }
  if (event.type === GRANT_CHANGE_TYPE) {
    const grant = readGrant(event)
    if (event.payload.change === 'revoked') {
      // The engine's projection decides what the principal holds on the
      // resource after the revoke (AC-2, I4): the rows of that pair are
      // replaced by it, so a live append and a rebuild agree.
      const rows = await client.query<{ payload: Record<string, unknown>; seq: string }>(
        `select payload, seq from events where type = $1 and seq <= $2 order by seq`,
        [GRANT_CHANGE_TYPE, event.seq]
      )
      const held = grantsOf(
        rows.rows.map((row) => ({
          seq: Number(row.seq),
          operationId: '',
          type: GRANT_CHANGE_TYPE,
          at: 0,
          payload: row.payload,
        }))
      ).filter((entry) => entry.principal === grant.principal && entry.resource === grant.resource)
      await client.query('delete from grants where principal = $1 and resource = $2', [
        grant.principal,
        grant.resource,
      ])
      for (const entry of held) {
        await client.query(
          `insert into grants (principal, resource, scopes, seq) values ($1, $2, $3::text[], $4)
           on conflict (principal, resource, scopes) do update set seq = excluded.seq`,
          [entry.principal, entry.resource, entry.scopes, event.seq]
        )
      }
      return
    }
    await client.query(
      `insert into grants (principal, resource, scopes, seq)
       values ($1, $2, $3::text[], $4)
       on conflict (principal, resource, scopes) do update set seq = excluded.seq`,
      [grant.principal, grant.resource, grant.scopes, event.seq]
    )
    return
  }
  if (event.type === TEAM_CHANGE_TYPE) {
    // A team and its members are a projection of the log (AS-6, I4): the
    // rows follow the same fold as the engine's teamsOf.
    const { team, change, member } = event.payload
    if (typeof team !== 'string') {
      throw new Error(`events: malformed ${TEAM_CHANGE_TYPE} payload at seq ${event.seq}`)
    }
    if (change === 'created') {
      await client.query(
        `insert into teams (slug, name, seq) values ($1, $1, $2)
         on conflict (slug) do update set seq = excluded.seq`,
        [team, event.seq]
      )
      return
    }
    if (typeof member !== 'string') return
    if (change === 'member-added') {
      await client.query(
        `insert into team_members (team_slug, principal, seq) values ($1, $2, $3)
         on conflict (team_slug, principal) do update set seq = excluded.seq`,
        [team, member, event.seq]
      )
    } else if (change === 'member-removed') {
      await client.query('delete from team_members where team_slug = $1 and principal = $2', [
        team,
        member,
      ])
    }
    return
  }
  if (event.type === ABSENCE_CHANGE_TYPE) {
    const { absence, change, person, standIn, from, until } = event.payload
    if (change === 'ended') {
      // One that ends before it began never ran, so no message says that it is over.
      await client.query(
        `update absences
         set ends_at = $2, seq = $3, over_at = case when starts_at >= $2 then $4::bigint end
         where id = $1`,
        [absence, until, event.seq, event.at]
      )
      return
    }
    await client.query(
      `insert into absences (id, person, stand_in, starts_at, ends_at, start_seq, seq)
       values ($1, $2, $3, $4, $5, $6, $6)
       on conflict (id) do update
         set start_seq = case when absences.stand_in = excluded.stand_in
                              then absences.start_seq else excluded.seq end,
             started_at = case when absences.stand_in = excluded.stand_in
                               then absences.started_at end,
             stand_in = excluded.stand_in,
             starts_at = excluded.starts_at,
             ends_at = excluded.ends_at,
             seq = excluded.seq`,
      [absence, person, standIn, from, until, event.seq]
    )
    return
  }
  if (event.type === ABSENCE_STARTED || event.type === ABSENCE_ENDED) {
    const column = event.type === ABSENCE_STARTED ? 'started_at' : 'over_at'
    await client.query(`update absences set ${column} = $2 where id = $1`, [
      event.payload.absence,
      event.at,
    ])
    return
  }
  if (event.type === PRINCIPAL_UPDATED_TYPE) {
    const principal = readPrincipal(event)
    await client.query(
      `insert into principals (id, display_name, email, groups, seq)
       values ($1, $2, $3, $4::jsonb, $5)
       on conflict (id) do update
         set display_name = excluded.display_name,
             email = excluded.email,
             groups = excluded.groups,
             seq = excluded.seq`,
      [
        principal.id,
        principal.displayName,
        principal.email ?? null,
        JSON.stringify(principal.groups),
        event.seq,
      ]
    )
    return
  }
  if (event.type === INSTANCE_STARTED) {
    const start = readStart(event)
    // The number counts the starts on the log (ADR 0026). The append has the
    // log's turn, so no two starts read the same highest number.
    await numberStarts(client, event.seq)
    // A start is a private draft (ADR 0014): the row records the request form
    // as the current step and the starter, with no task row and no timer,
    // until the submit routes it.
    await client.query(
      `insert into instances
         (id, flow_slug, definition_version, current_step, status, starter, values, version, holder, submitted, done, queue, seq)
       values ($1, $2, $3, $4, 'draft', $5, $6::jsonb, 0, null, false, false, $7, $8)
       on conflict (id) do update
         set flow_slug = excluded.flow_slug,
             definition_version = excluded.definition_version,
             current_step = excluded.current_step,
             status = excluded.status,
             starter = excluded.starter,
             values = excluded.values,
             version = excluded.version,
             holder = excluded.holder,
             submitted = excluded.submitted,
             done = excluded.done,
             queue = excluded.queue,
             seq = excluded.seq`,
      [
        start.instanceId,
        start.flow,
        start.definitionVersion,
        start.currentStep,
        start.starter,
        JSON.stringify(start.values),
        start.queue ?? null,
        event.seq,
      ]
    )
    return
  }
  if (event.type === DRAFT_REBOUND) {
    const { instanceId, definitionVersion } = event.payload
    if (typeof instanceId !== 'string' || typeof definitionVersion !== 'string') {
      throw new Error(`events: malformed ${DRAFT_REBOUND} payload at seq ${event.seq}`)
    }
    await client.query('update instances set definition_version = $2, seq = $3 where id = $1', [
      instanceId,
      definitionVersion,
      event.seq,
    ])
    return
  }
  if (event.type === DRAFT_EDITED) {
    const edit = readDraftEdit(event)
    await client.query(
      `update instances set values = values || $2::jsonb, seq = $3 where id = $1`,
      [edit.instanceId, JSON.stringify(edit.values), event.seq]
    )
    return
  }
  if (event.type === STEP_CLAIMED) {
    const claim = readClaim(event)
    await client.query(
      `update instances set holder = $2, status = 'in-progress', queue = null, version = version + 1, seq = $3
       where id = $1`,
      [claim.instanceId, claim.holder, event.seq]
    )
    await client.query(
      `update tasks set holder = $3, state = 'opened', last_activity_at = $4, seq = $5
       where instance_id = $1 and step = $2`,
      [claim.instanceId, claim.step, claim.holder, event.at, event.seq]
    )
    return
  }
  if (event.type === STEP_COMPLETED) {
    const completion = readCompletion(event)
    // The completion records the step it entered (WF-1, I4); an older event
    // without the route advances in definition order.
    const next = completion.routed
      ? completion.currentStep === undefined
        ? undefined
        : await stepOfInstance(client, completion.instanceId, completion.currentStep)
      : await nextStepOf(client, completion.instanceId, completion.step)
    await client.query(
      `update instances
       set current_step = $2, holder = null, done = $3, status = $4,
           queue = $5, version = version + 1, seq = $6, values = values || $7::jsonb,
           result = $8
       where id = $1`,
      [
        completion.instanceId,
        next?.key ?? null,
        next === undefined,
        next === undefined ? 'done' : 'waiting',
        completion.queue ?? null,
        event.seq,
        JSON.stringify(readJsonRecord(event.payload.values)),
        typeof event.payload.result === 'string' ? event.payload.result : null,
      ]
    )
    await client.query(
      `update tasks set state = 'completed', completion = null, last_activity_at = $3, seq = $4
       where instance_id = $1 and step = $2`,
      [completion.instanceId, completion.step, event.at, event.seq]
    )
    // The completion closes the task, so its pending timers are cancelled in
    // the same event (SE-5, I2). A completion before the deadline therefore
    // sends no reminder and no escalation.
    await cancelStepTimers(client, {
      instanceId: completion.instanceId,
      step: completion.step,
      at: event.at,
      seq: event.seq,
    })
    if (next !== undefined) {
      const assignees = readAssignees(event.payload.assignees)
      await upsertTask(client, {
        instanceId: completion.instanceId,
        step: next.key,
        assignees,
        holder: null,
        state: 'available',
        queue: completion.queue ?? null,
        at: event.at,
        seq: event.seq,
      })
      // The next step enters now, so its timers count from this event (SE-3).
      const to = timerRecipient(assignees, next.key)
      await scheduleStepTimers(client, {
        instanceId: completion.instanceId,
        step: next,
        since: event.at,
        seq: event.seq,
        ...(to === undefined ? {} : { to }),
      })
    }
    return
  }
  if (event.type === TASK_RELEASED) {
    const released = readStepAndHolder(event)
    // The task returns to the pool (WF-5, AS-2): the row loses its holder
    // and waits to be opened again, and the version advances (I5).
    await client.query(
      `update instances set holder = null, status = 'waiting', version = version + 1, seq = $2
       where id = $1`,
      [released.instanceId, event.seq]
    )
    await client.query(
      `update tasks set holder = null, state = 'available', last_activity_at = $3, seq = $4
       where instance_id = $1 and step = $2`,
      [released.instanceId, released.step, event.at, event.seq]
    )
    return
  }
  if (event.type === TASK_REASSIGNED) {
    const moved = readStepAndHolder(event)
    const to = typeof event.payload.to === 'string' ? event.payload.to : null
    // The named principal holds the task and joins its assignees (WF-5).
    await client.query(
      `update instances set holder = $2, status = 'in-progress', queue = null, version = version + 1, seq = $3
       where id = $1`,
      [moved.instanceId, to, event.seq]
    )
    const assignees = await taskAssignees(client, moved.instanceId, moved.step)
    const merged = mergeAssignees(assignees, readAssignees(event.payload.assignees))
    await client.query(
      `update tasks
       set holder = $3, state = 'opened', assignees = $5::jsonb, queue = null, last_activity_at = $4, seq = $6
       where instance_id = $1 and step = $2`,
      [moved.instanceId, moved.step, to, event.at, JSON.stringify(merged), event.seq]
    )
    return
  }
  if (event.type === STEP_TAKEN_OVER) {
    const taken = readTakeover(event)
    // The holder moves to the actor who took the task over (AS-3, WF-5): the
    // instance and its task hold the new principal, the previous holder is
    // gone, and the version advances as the engine advanced it (I5). The
    // event keeps from, to, when and why on the log (I14, I4).
    await client.query(
      `update instances set holder = $2, status = 'in-progress', queue = null, version = version + 1, seq = $3
       where id = $1`,
      [taken.instanceId, taken.to, event.seq]
    )
    await client.query(
      `update tasks set holder = $3, state = 'opened', last_activity_at = $4, seq = $5
       where instance_id = $1 and step = $2`,
      [taken.instanceId, taken.step, taken.to, event.at, event.seq]
    )
    return
  }
  if (event.type === INSTANCE_SUBMITTED) {
    const submitted = readSubmission(event)
    // The submit completes the request form and routes the instance (ADR
    // 0014): the row enters the next step, or is done, with the version
    // advanced as the engine advanced it (I5), and the next step's task row
    // and timers are created exactly as a completion creates them. An older
    // submit without a route only marks the instance submitted.
    if (!submitted.routed) {
      await client.query(
        `update instances set submitted = true, values = $2::jsonb, seq = $3 where id = $1`,
        [submitted.instanceId, JSON.stringify(submitted.values), event.seq]
      )
      return
    }
    await client.query(
      `update instances
       set submitted = true, values = $2::jsonb, current_step = $3, holder = null,
           done = $4, status = $5, queue = $6, version = version + 1, seq = $7
       where id = $1`,
      [
        submitted.instanceId,
        JSON.stringify(submitted.values),
        submitted.currentStep ?? null,
        submitted.currentStep === undefined,
        submitted.currentStep === undefined ? 'done' : 'waiting',
        submitted.queue ?? null,
        event.seq,
      ]
    )
    if (submitted.currentStep !== undefined) {
      await upsertTask(client, {
        instanceId: submitted.instanceId,
        step: submitted.currentStep,
        assignees: submitted.assignees,
        holder: null,
        state: 'available',
        queue: submitted.queue ?? null,
        at: event.at,
        seq: event.seq,
      })
      const step = await stepOfInstance(client, submitted.instanceId, submitted.currentStep)
      if (step !== undefined) {
        const to = timerRecipient(submitted.assignees, submitted.currentStep)
        await scheduleStepTimers(client, {
          instanceId: submitted.instanceId,
          step,
          since: event.at,
          seq: event.seq,
          ...(to === undefined ? {} : { to }),
        })
      }
    }
    return
  }
  if (event.type === STEP_SENT_BACK) {
    const sentBack = readSendBack(event)
    // The instance returns to the named step as the next revision (WF-3). The
    // holder is cleared, so the target step's people claim it again. A send
    // back to the request form, the first step, makes the instance a draft
    // again (ADR 0014): the starter corrects it and submits it again, so no
    // task row and no timer exist until that submit.
    const draftAgain = (await firstStepOf(client, sentBack.instanceId))?.key === sentBack.to
    await client.query(
      `update instances
       set current_step = $2,
           holder = null,
           done = false,
           status = $6,
           submitted = $7,
           queue = $4,
           version = version + 1,
           revisions = revisions || jsonb_build_object($2::text, $3::integer),
           seq = $5
       where id = $1`,
      [
        sentBack.instanceId,
        sentBack.to,
        sentBack.revision,
        sentBack.queue ?? null,
        event.seq,
        draftAgain ? 'draft' : 'waiting',
        !draftAgain,
      ]
    )
    // The step that sent the task back keeps its history: its task is no
    // longer open, so it leaves the inbox without deleting a row (I4).
    await client.query(
      `update tasks
       set holder = null, state = 'sent-back', completion = null, last_activity_at = $3, seq = $4
       where instance_id = $1 and step = $2`,
      [sentBack.instanceId, sentBack.from, event.at, event.seq]
    )
    // The step that sent the task back is no longer open, so its pending
    // timers are cancelled in this event (SE-5, I2).
    await cancelStepTimers(client, {
      instanceId: sentBack.instanceId,
      step: sentBack.from,
      at: event.at,
      seq: event.seq,
    })
    if (draftAgain) return
    // The target task is open again with the assignees the engine resolved for
    // that step (AS-4, I13). That is the row the inbox and the task read use.
    await upsertTask(client, {
      instanceId: sentBack.instanceId,
      step: sentBack.to,
      assignees: sentBack.assignees,
      holder: null,
      state: 'available',
      queue: sentBack.queue ?? null,
      at: event.at,
      seq: event.seq,
    })
    // The target step's timers count from the send back that reopened it.
    const targetStep = await stepOfInstance(client, sentBack.instanceId, sentBack.to)
    if (targetStep !== undefined) {
      const to = timerRecipient(sentBack.assignees, sentBack.to)
      await scheduleStepTimers(client, {
        instanceId: sentBack.instanceId,
        step: targetStep,
        since: event.at,
        seq: event.seq,
        ...(to === undefined ? {} : { to }),
      })
    }
    return
  }
  if (event.type === INSTANCE_WITHDRAWN || event.type === INSTANCE_CANCELLED) {
    const close = readStepAndHolder(event)
    const kind = event.type === INSTANCE_WITHDRAWN ? 'withdrawn' : 'cancelled'
    // The close marker is derived state (WF-4, S13): the open task ends, the
    // previous step and holder stay for the undo, and the version advances as
    // the engine advanced it (I5). The close event itself stays on the log
    // (I4); the undo is a separate event that clears the marker.
    await client.query(
      `update instances
       set current_step = null,
           holder = null,
           queue = null,
           done = false,
           status = $2,
           withdrawal = $2,
           previous_step = $3,
           previous_holder = $4,
           closed_at = $5,
           closed_by = $6,
           version = version + 1,
           seq = $7
       where id = $1`,
      [close.instanceId, kind, close.step, close.holder, event.at, event.actor ?? null, event.seq]
    )
    // The closed task leaves the open set; the inbox reads the instance's
    // open state too, so a closed instance is absent from every tab (VT-1).
    await client.query(
      `update tasks
       set holder = null, state = $3, last_activity_at = $4, seq = $5
       where instance_id = $1 and step = $2`,
      [close.instanceId, close.step, kind, event.at, event.seq]
    )
    // A close ends the open task, so its pending timers are cancelled in the
    // same event and neither a reminder nor the escalation follows (SE-5, I2).
    await cancelStepTimers(client, {
      instanceId: close.instanceId,
      step: close.step,
      at: event.at,
      seq: event.seq,
    })
    return
  }
  if (event.type === INSTANCE_UNDONE) {
    const restore = readStepAndHolder(event)
    // The undo restores the step and holder the close recorded and clears the
    // close marker (WF-5, I4). The close event stays on the log; this event is
    // the compensation that the task page reads back. The task row kept the
    // queue, because who can act on it did not change (I10, AS-5).
    await client.query(
      `update instances
       set current_step = $2,
           holder = $3,
           queue = (select queue from tasks where instance_id = $1 and step = $2),
           done = false,
           status = case when $3::text is null then 'waiting' else 'in-progress' end,
           withdrawal = null,
           previous_step = null,
           previous_holder = null,
           closed_at = null,
           closed_by = null,
           version = version + 1,
           seq = $4
       where id = $1`,
      [restore.instanceId, restore.step, restore.holder, event.seq]
    )
    await client.query(
      `update tasks
       set holder = $3,
           state = case when $3::text is null then 'available' else 'opened' end,
           last_activity_at = $4,
           seq = $5
       where instance_id = $1 and step = $2`,
      [restore.instanceId, restore.step, restore.holder, event.at, event.seq]
    )
    // The close cancelled the task's pending timers (SE-5), so the undo
    // schedules them again from the step's settings and the undo time (S13,
    // WF-5, SE-5). A cancelled row keeps its I3 key: a reminder is re-armed and
    // a new deadline occurrence inserts a new escalation, so a stale or
    // duplicate undo adds no second row (I3).
    const restoreStep = await stepOfInstance(client, restore.instanceId, restore.step)
    if (restoreStep !== undefined) {
      const assignees = await taskAssignees(client, restore.instanceId, restore.step)
      const to = restore.holder ?? timerRecipient(assignees, restore.step)
      await scheduleStepTimers(client, {
        instanceId: restore.instanceId,
        step: restoreStep,
        since: event.at,
        seq: event.seq,
        ...(to === undefined ? {} : { to }),
      })
    }
    return
  }
  if (event.type === EVENT_UNDONE) {
    // A compensating event undoes the latest action on an instance (S16, D6,
    // I4): the projection folds the instance again from the log up to this
    // event, with the undone action folded out, and writes the instance row,
    // the task rows from the tracker, and the timers of the restored step.
    // An undone decision leaves its step open, so its timers run on and
    // projectRound does the rest (AS-7).
    const instanceId = event.payload.instanceId
    const undone = await client.query<{ type: string }>('select type from events where seq = $1', [
      event.payload.eventId,
    ])
    // An email that has not gone out would tell people what is no longer true
    // (A2, S16). A connector call that has not run is left out by the worker.
    await client.query(
      `update outbox set status = 'suppressed'
       where seq = $1 and status in ('queued', 'failed') and effect not like 'connector:%'`,
      [event.payload.eventId]
    )
    if (typeof instanceId === 'string' && undone.rows[0]?.type !== STEP_DECIDED) {
      await reprojectInstance(client, instanceId, event)
    }
    return
  }
  if (event.type === TIMER_FIRED) {
    const fired = readTimerFired(event)
    // The timer fired at most once (I3): the claim and this mark share the one
    // transaction that appended the event.
    await client.query(
      `update timers set fired_at = $2, seq = $3 where id = $1 and fired_at is null`,
      [fired.timerId, event.at, event.seq]
    )
    // A step without a deadline keeps reminding: the next interval's reminder
    // is scheduled in the same event that records this one firing (SE-3).
    const [entry] = outboxOfEvent(event)
    if (fired.kind === 'reminder' && entry !== undefined) {
      const whole = await stepOfInstance(client, fired.instanceId, fired.step)
      const { part } = entry.payload
      const step =
        whole === undefined
          ? undefined
          : stepOfPart(
              whole,
              whole.parts?.find(({ key }) => key === part)
            )
      if (step !== undefined && step.deadlineMinutes === undefined) {
        const occurrence = Number(entry.payload.occurrence)
        const at = Number(entry.payload.at)
        const interval = (step.reminderMinutes ?? 0) * MINUTE_MS
        if (Number.isInteger(occurrence) && Number.isFinite(at) && interval > 0) {
          const to = typeof entry.payload.to === 'string' ? entry.payload.to : undefined
          await scheduleNextReminder(client, {
            instanceId: fired.instanceId,
            step,
            since: at - occurrence * interval,
            occurrence: occurrence + 1,
            seq: event.seq,
            ...(to === undefined ? {} : { to }),
            ...(typeof part === 'string' ? { part } : {}),
          })
        }
      }
    }
    // The escalation adds its targets to the task and to the instance's
    // assignees (SE-4, I4). The occurrence is the event: a read folds the same
    // `adds` labels from the log, and this projection stores the same members
    // in the task row that the inbox reads (I2, I4).
    if (fired.kind === 'escalation') {
      // The firing records the resolved targets, so a group add replays from
      // the log (I4, I6, I13). An older event without the field folds its
      // labels through the team membership as before.
      const recorded = escalationAssigneesOfEvent(event)
      const labels = escalationAddsOfEvent(event)
      if (recorded !== undefined || labels.length > 0) {
        const membership = await teamMembershipAt(client, event.seq)
        const part = typeof event.payload.part === 'string' ? event.payload.part : undefined
        const added = recorded ?? assigneesAddedBy(fired.step, labels, membership, part)
        const assignees = await taskAssignees(client, fired.instanceId, fired.step)
        const merged = mergeAssignees(assignees, added)
        await client.query(
          `update tasks set assignees = $3::jsonb, seq = $4
           where instance_id = $1 and step = $2`,
          [fired.instanceId, fired.step, JSON.stringify(merged), event.seq]
        )
        // Somebody whom the escalation adds takes the task off the queue (I10,
        // AS-5). A group step answers for itself (projectRound).
        if (added.some((assignee) => assignee.members.length > 0)) {
          await client.query(
            'update tasks set queue = null where instance_id = $1 and step = $2 and completion is null',
            [fired.instanceId, fired.step]
          )
          await client.query(
            `update instances i set queue = null where i.id = $1 and i.current_step = $2
               and exists (select 1 from tasks t
                 where t.instance_id = i.id and t.step = $2 and t.queue is null)`,
            [fired.instanceId, fired.step]
          )
        }
      }
    }
    return
  }
  if (event.type === FILE_REDACTED) {
    // The one content that the log takes away (D5); a rebuild and a restore find it gone.
    await client.query('delete from file_contents where id = $1', [event.payload.file])
    return
  }
  if (event.type === SEED_CLEARED_TYPE) {
    // The records are already marked cleared in the same transaction (DE-4).
    // Remove their projections again, so a live append and a rebuild agree.
    await deleteClearedSeedProjections(client)
  }
}

/**
 * Project the side effects that one event carries (I2, I4, SE-1). The row id is
 * deterministic from the event's client operation id and the entry's index, so
 * a rebuild and a replay insert the same ids and a duplicate insert is a no-op
 * (I1, I3). The instance and flow are stored beside the entry so the template
 * can build the link (SE-2).
 */
async function projectOutbox(client: PoolClient, event: Event): Promise<void> {
  const entries = outboxOfEvent(event)
  if (entries.length === 0) return
  const eventInstance = await instanceIdOfEvent(client, event)
  // A start carries its flow on the event before the instance row exists; the
  // other side effects read the slug from the instance projection (I4, SE-2).
  const eventFlow = event.payload.flow
  const flowOfEvent =
    typeof eventFlow === 'string'
      ? eventFlow
      : eventInstance === undefined
        ? null
        : await flowSlugOfInstance(client, eventInstance)
  for (const [index, entry] of entries.entries()) {
    // The start of an absence is about no request, and each alert in it names one (AS-8).
    const named =
      eventInstance === undefined && typeof entry.payload.instance === 'string'
        ? entry.payload.instance
        : undefined
    const instanceId = eventInstance ?? named
    const flowSlug = named === undefined ? flowOfEvent : await flowSlugOfInstance(client, named)
    await client.query(
      `insert into outbox
         (id, effect, payload, created_at, delivered_at, seq, instance_id, flow_slug,
          status, attempts, next_attempt_at, last_error, sent_at)
       values ($1, $2, $3::jsonb, $4, null, $5, $6, $7, 'queued', 0, 0, null, null)
       on conflict (id) do nothing`,
      [
        outboxRowId(event.operationId, index),
        entry.operation,
        JSON.stringify(entry.payload),
        event.at,
        event.seq,
        instanceId ?? null,
        flowSlug,
      ]
    )
  }
}

/** The deterministic id of one outbox row (I3): the operation id and the entry index. */
function outboxRowId(operationId: string, index: number): string {
  return `${operationId}:${index}`
}

/**
 * The instance that an event's side effect belongs to (SE-2). A submit, a send
 * back, a close and a takeover name it on their payload; an `event.undone@1`
 * names the event it compensates, so its instance is that event's instance.
 */
async function instanceIdOfEvent(client: PoolClient, event: Event): Promise<string | undefined> {
  const direct = event.payload.instanceId ?? event.payload.instance
  if (typeof direct === 'string') return direct
  const undoOf = event.payload.eventId
  if (typeof undoOf !== 'number') return undefined
  const result = await client.query<{ instance_id: string | null }>(
    `select payload->>'instanceId' as instance_id from events where seq = $1`,
    [undoOf]
  )
  return result.rows[0]?.instance_id ?? undefined
}

/** The flow slug that an instance runs, from the instance projection (I4, SE-2). */
async function flowSlugOfInstance(client: PoolClient, instanceId: string): Promise<string | null> {
  const result = await client.query<{ flow_slug: string }>(
    'select flow_slug from instances where id = $1',
    [instanceId]
  )
  return result.rows[0]?.flow_slug ?? null
}

/** One resolved task row, folded from an instance event (I4, I13). */
type TaskRow = {
  readonly instanceId: string
  readonly step: string
  readonly assignees: readonly Assignee[]
  readonly holder: string | null
  readonly state: string
  /** The Unroutable queue when the task resolved to nobody (I10, AS-5). */
  readonly queue: string | null
  readonly at: number
  readonly seq: number
}

/** Insert or replace one task row, so a rebuild reproduces the same projection (I4). */
async function upsertTask(client: PoolClient, task: TaskRow): Promise<void> {
  await client.query(
    `insert into tasks
       (id, instance_id, step, holder, state, assignees, queue, last_activity_at, seq)
     values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
     on conflict (id) do update
       set holder = excluded.holder,
           state = excluded.state,
           assignees = excluded.assignees,
           queue = excluded.queue,
           last_activity_at = excluded.last_activity_at,
           seq = excluded.seq`,
    [
      taskId(task.instanceId, task.step),
      task.instanceId,
      task.step,
      task.holder,
      task.state,
      JSON.stringify(task.assignees),
      task.queue,
      task.at,
      task.seq,
    ]
  )
}

/** The stable id of one step's task on one instance (I4). */
function taskId(instanceId: string, step: string): string {
  return `${instanceId}:${step}`
}

/** Map one `seed_records` row to its type. */
function seedRecordRow(row: {
  readonly profile: string
  readonly kind: SeedRecordKind
  readonly id: string
  readonly created_at: string
  readonly cleared_at: string | null
}): SeedRecord {
  return {
    profile: row.profile,
    kind: row.kind,
    id: row.id,
    createdAt: Number(row.created_at),
    clearedAt: row.cleared_at === null ? null : Number(row.cleared_at),
  }
}

/**
 * Delete every projection that a cleared seed record created (DE-4, I4). The
 * function is idempotent: a missing row is already gone. A user record has no
 * local projection except the principal cache; its Keycloak user is deleted by
 * the caller because the directory is not in this database.
 */
async function deleteClearedSeedProjections(client: PoolClient): Promise<void> {
  const result = await client.query<{ kind: SeedRecordKind; id: string }>(
    'select kind, id from seed_records where cleared_at is not null order by created_at, kind, id'
  )
  for (const record of result.rows) {
    if (record.kind === 'user') {
      await client.query('delete from principals where id = $1', [record.id])
      continue
    }
    if (record.kind === 'team') {
      await client.query('delete from team_members where team_slug = $1', [record.id])
      await client.query('delete from teams where slug = $1', [record.id])
      continue
    }
    if (record.kind === 'group') {
      // A directory group has no local projection; the caller deletes it from
      // Keycloak, as it deletes a user (DE-4, ID-6).
      continue
    }
    if (record.kind === 'flow') {
      await client.query('delete from flow_versions where slug = $1', [record.id])
      await client.query('delete from flows where slug = $1', [record.id])
      await client.query('delete from flow_saves where slug = $1', [record.id])
      continue
    }
    if (record.kind === 'instance') {
      await client.query('delete from tasks where instance_id = $1', [record.id])
      await client.query('delete from timers where instance_id = $1', [record.id])
      await client.query('delete from instances where id = $1', [record.id])
      continue
    }
    const grant = readSeedGrantId(record.id)
    if (grant !== undefined) {
      await client.query(
        'delete from grants where principal = $1 and resource = $2 and scopes = $3::text[]',
        [grant.principal, grant.resource, grant.scopes]
      )
    }
  }
}

/** Read the grant key that a seed record holds, or undefined when it is malformed. */
function readSeedGrantId(
  id: string
):
  | { readonly principal: string; readonly resource: string; readonly scopes: readonly string[] }
  | undefined {
  try {
    const value = JSON.parse(id) as unknown
    if (!Array.isArray(value) || value.length !== 3) return undefined
    const [principal, resource, scopes] = value
    if (typeof principal !== 'string' || typeof resource !== 'string') return undefined
    if (!isStringArray(scopes)) return undefined
    return { principal, resource, scopes }
  } catch {
    return undefined
  }
}

/** The step that follows one key in the definition that the instance pins (WF-1, DF-2). */
async function nextStepOf(
  client: PoolClient,
  instanceId: string,
  step: string
): Promise<FlowStep | undefined> {
  const result = await client.query<{ definition: unknown }>(
    `select v.definition
     from instances i
     join flow_versions v on v.content_hash = i.definition_version
     where i.id = $1`,
    [instanceId]
  )
  const row = result.rows[0]
  if (row === undefined) return undefined
  return nextStep(readStoredDefinition(row.definition, `instance ${instanceId}`), step)
}

/** One step of the definition that the instance pins, or undefined when it has none (DF-2, S12). */
/**
 * Project one instance again from the log up to an event (S16, D6, I4): the
 * engine's own fold decides the instance, so the live append and a rebuild
 * reproduce the same rows from the same events. The instance row takes the
 * fold's state, the task rows take the tracker's state per step (a step not
 * reached has no row), and the timers of the restored current step count from
 * the compensating event, as they do after the undo of a close (SE-5).
 */
async function reprojectInstance(
  client: PoolClient,
  instanceId: string,
  event: Event
): Promise<void> {
  // Its own events are enough, so an undo does not read a log of any length.
  const log = await readInstanceLog(client, instanceId, event.seq)
  const instance = instanceOf(log, instanceId)
  if (instance === undefined) return
  const published = publishedByHash(log, instance.definitionVersion)
  if (published === undefined) return
  const state = instanceStatus(instance)
  await client.query(
    `update instances
     set current_step = $2, holder = $3, status = $4, done = $5, submitted = $6,
         queue = $7, version = $8, values = $9::jsonb, seq = $10, result = $11
     where id = $1`,
    [
      instanceId,
      instance.currentStep ?? null,
      instance.holder ?? null,
      state,
      instance.done === true,
      instance.submitted !== false,
      instance.queue ?? null,
      instance.version ?? 0,
      JSON.stringify(instance.values ?? {}),
      event.seq,
      instance.result ?? null,
    ]
  )
  const tracker = trackerOf(instance, published.definition, log)
  for (const entry of tracker) {
    if (entry.state === 'not-reached') {
      await client.query('delete from tasks where instance_id = $1 and step = $2', [
        instanceId,
        entry.key,
      ])
      continue
    }
    const assignees = instance.assignees.filter((assignee) => assignee.step === entry.key)
    await upsertTask(client, {
      instanceId,
      step: entry.key,
      assignees,
      holder: entry.state === 'opened' ? (entry.holder ?? null) : null,
      state: taskStateOf(entry.state),
      queue: entry.key === instance.currentStep ? (instance.queue ?? null) : null,
      at: entry.lastActivityAt ?? entry.startAt ?? event.at,
      seq: event.seq,
    })
  }
  // The undone action may have entered or left a step: every pending timer of
  // the instance is cancelled, and the restored current step's timers count
  // from the undo (SE-5, I3).
  await client.query(
    `update timers set cancelled_at = $2, seq = $3
     where instance_id = $1 and cancelled_at is null and fired_at is null`,
    [instanceId, event.at, event.seq]
  )
  if (instance.currentStep !== undefined && instance.submitted !== false) {
    const step = await stepOfInstance(client, instanceId, instance.currentStep)
    if (step !== undefined) {
      const to = instance.holder ?? timerRecipient(instance.assignees, instance.currentStep)
      await scheduleStepTimers(client, {
        instanceId,
        step,
        since: event.at,
        seq: event.seq,
        ...(to === undefined ? {} : { to }),
      })
    }
  }
}

/** The instance row's status of a folded instance (VT-2): the same words the engine's status uses. */
function instanceStatus(instance: ProjectedInstance): string {
  if (instance.withdrawal !== undefined) return instance.withdrawal
  if (instance.done === true) return 'done'
  if (instance.submitted === false) return 'draft'
  return instance.holder === undefined ? 'waiting' : 'in-progress'
}

/** The task row state of one tracker state (VT-2). */
function taskStateOf(state: string): string {
  switch (state) {
    case 'unopened':
      return 'available'
    case 'opened':
      return 'opened'
    default:
      return state
  }
}

/** The request form of an instance's pinned definition: its first step (ADR 0014). */
async function firstStepOf(client: PoolClient, instanceId: string): Promise<FlowStep | undefined> {
  const result = await client.query<{ definition: unknown }>(
    `select v.definition
     from instances i
     join flow_versions v on v.content_hash = i.definition_version
     where i.id = $1`,
    [instanceId]
  )
  const row = result.rows[0]
  if (row === undefined) return undefined
  return readStoredDefinition(row.definition, `instance ${instanceId}`).steps[0]
}

async function stepOfInstance(
  client: PoolClient,
  instanceId: string,
  step: string
): Promise<FlowStep | undefined> {
  const pinned = await client.query<{ hash: string }>(
    'select definition_version as hash from instances where id = $1',
    [instanceId]
  )
  const hash = pinned.rows[0]?.hash
  return hash === undefined ? undefined : stepOfVersion(client, hash, step)
}

/**
 * Give a number to every start up to a position that has none, in log order (ADR
 * 0026). There is more than one after a server of the version before kept
 * running through the upgrade: it starts requests and knows no numbers. They
 * come before the next one, so a rebuild gives each the same number (I4).
 */
async function numberStarts(client: PoolClient, through: number): Promise<void> {
  await client.query(
    `with last as (
       select coalesce(max(number), 1000) as number, coalesce(max(seq), 0) as seq
       from (select number, seq from request_numbers order by number desc limit 1) newest
     )
     insert into request_numbers (instance_id, number, seq)
     select starts.id, last.number + row_number() over (order by starts.seq), starts.seq
     from last, lateral (
       select e.payload->>'instanceId' as id, min(e.seq) as seq from events e
       where e.type = $1 and e.seq > last.seq and e.seq <= $2
         and not exists (
           select 1 from request_numbers n where n.instance_id = e.payload->>'instanceId')
       group by 1
     ) starts
     on conflict (instance_id) do nothing`,
    [INSTANCE_STARTED, through]
  )
}

/** Number the requests that a server of the version before started (ADR 0026). */
export async function numberMissedStarts(pool: Pool): Promise<void> {
  await inLogTurn(pool, (client) => numberStarts(client, Number.MAX_SAFE_INTEGER))
}

/** One step of a published version, by the content hash of the version. */
async function stepOfVersion(
  client: PoolClient,
  hash: string,
  step: string
): Promise<FlowStep | undefined> {
  let steps = stepsByHash.get(hash)
  if (steps === undefined) {
    const result = await client.query<{ definition: unknown }>(
      'select definition from flow_versions where content_hash = $1 limit 1',
      [hash]
    )
    const row = result.rows[0]
    if (row === undefined) return undefined
    steps = readStoredDefinition(row.definition, `version ${hash}`).steps
    if (stepsByHash.size >= HELD_DEFINITIONS) stepsByHash.clear()
    stepsByHash.set(hash, steps)
  }
  return steps.find((candidate) => candidate.key === step)
}

/**
 * The steps of the published definitions that this process read, by content
 * hash. A published version never changes (DF-2), so an entry is never stale.
 */
const stepsByHash = new Map<string, readonly FlowStep[]>()
const HELD_DEFINITIONS = 200

/**
 * The team membership that a task sees at one point on the log (AS-4, SE-4):
 * the `config.team.changed@1` events up to the firing, folded by the engine's
 * own team projection. A rebuild replays the same prefix, so the added members
 * of an escalation do not depend on a second store (I4, I6).
 */
async function teamMembershipAt(
  client: PoolClient,
  seq: number
): Promise<ReturnType<typeof teamMembership>> {
  const result = await client.query<EventRow>(
    `select seq, operation_id, type, at, received_at, actor, via, payload from events
     where type = $1 and seq <= $2 order by seq`,
    [TEAM_CHANGE_TYPE, seq]
  )
  return teamMembership(result.rows.map(eventOf))
}

/** The resolved assignees that a task row holds, or none when the row is absent (SE-4, I4). */
async function taskAssignees(
  client: PoolClient,
  instanceId: string,
  step: string
): Promise<readonly Assignee[]> {
  const result = await client.query<{ assignees: readonly Assignee[] }>(
    'select assignees from tasks where instance_id = $1 and step = $2',
    [instanceId, step]
  )
  return result.rows[0]?.assignees ?? []
}

/** Read the start payload that the projection folds (I4, I13, #222). */
function readStart(event: Event): {
  instanceId: string
  flow: string
  definitionVersion: string
  currentStep: string
  assignees: readonly Assignee[]
  starter: string | null
  values: Record<string, unknown>
  queue: string | null
} {
  const { instanceId, flow, definitionVersion, currentStep, starter } = event.payload
  if (
    typeof instanceId !== 'string' ||
    typeof flow !== 'string' ||
    typeof definitionVersion !== 'string' ||
    typeof currentStep !== 'string'
  ) {
    throw new Error(`events: malformed ${INSTANCE_STARTED} payload at seq ${event.seq}`)
  }
  return {
    instanceId,
    flow,
    definitionVersion,
    currentStep,
    assignees: readAssignees(event.payload.assignees),
    starter: typeof starter === 'string' ? starter : null,
    values: readJsonRecord(event.payload.values),
    queue: typeof event.payload.queue === 'string' ? event.payload.queue : null,
  }
}

/** Read a claim payload that the projection folds (I4). */
function readClaim(event: Event): { instanceId: string; step: string; holder: string } {
  const { instanceId, step, holder } = event.payload
  if (typeof instanceId !== 'string' || typeof step !== 'string' || typeof holder !== 'string') {
    throw new Error(`events: malformed ${STEP_CLAIMED} payload at seq ${event.seq}`)
  }
  return { instanceId, step, holder }
}

/** Read a completion payload that the projection folds (I4). */
function readCompletion(event: Event): {
  instanceId: string
  step: string
  queue: string | null
  routed: boolean
  currentStep: string | undefined
} {
  const { instanceId, step, currentStep, done } = event.payload
  if (typeof instanceId !== 'string' || typeof step !== 'string') {
    throw new Error(`events: malformed ${STEP_COMPLETED} payload at seq ${event.seq}`)
  }
  return {
    instanceId,
    step,
    queue: typeof event.payload.queue === 'string' ? event.payload.queue : null,
    routed: typeof currentStep === 'string' || done === true,
    currentStep: typeof currentStep === 'string' ? currentStep : undefined,
  }
}

/** Read a `timer.fired@1` payload that the projection folds (SE-3, SE-4, I3). */
function readTimerFired(event: Event): {
  timerId: string
  instanceId: string
  step: string
  kind: 'reminder' | 'escalation'
} {
  const { timerId, instanceId, step, kind } = event.payload
  if (
    typeof timerId !== 'string' ||
    typeof instanceId !== 'string' ||
    typeof step !== 'string' ||
    (kind !== 'reminder' && kind !== 'escalation')
  ) {
    throw new Error(`events: malformed ${TIMER_FIRED} payload at seq ${event.seq}`)
  }
  return { timerId, instanceId, step, kind }
}

/** Read a submit payload that the projection folds (I4, FM-7, ADR 0014). */
function readSubmission(event: Event): {
  instanceId: string
  values: Record<string, unknown>
  routed: boolean
  currentStep: string | undefined
  assignees: readonly Assignee[]
  queue: string | null
} {
  const { instanceId, currentStep, done, queue } = event.payload
  if (typeof instanceId !== 'string') {
    throw new Error(`events: malformed ${INSTANCE_SUBMITTED} payload at seq ${event.seq}`)
  }
  return {
    instanceId,
    values: readJsonRecord(event.payload.values),
    routed: typeof currentStep === 'string' || done === true,
    currentStep: typeof currentStep === 'string' ? currentStep : undefined,
    assignees: readAssignees(event.payload.assignees),
    queue: typeof queue === 'string' ? queue : null,
  }
}

/** Read a draft edit payload that the projection folds (I4, ADR 0014). */
function readDraftEdit(event: Event): { instanceId: string; values: Record<string, unknown> } {
  const { instanceId } = event.payload
  if (typeof instanceId !== 'string') {
    throw new Error(`events: malformed ${DRAFT_EDITED} payload at seq ${event.seq}`)
  }
  return { instanceId, values: readJsonRecord(event.payload.values) }
}

/** Read a takeover payload that the projection folds (AS-3, S10, I4, I14). */
function readTakeover(event: Event): {
  instanceId: string
  step: string
  from: string
  to: string
  when: number
  why: string
} {
  const { instanceId, step, from, to, when, why } = event.payload
  if (
    typeof instanceId !== 'string' ||
    typeof step !== 'string' ||
    typeof from !== 'string' ||
    typeof to !== 'string' ||
    typeof when !== 'number' ||
    typeof why !== 'string'
  ) {
    throw new Error(`events: malformed ${STEP_TAKEN_OVER} payload at seq ${event.seq}`)
  }
  return { instanceId, step, from, to, when, why }
}

/** Read a send-back payload that the projection folds (WF-3, I4). */
function readSendBack(event: Event): {
  instanceId: string
  from: string
  to: string
  revision: number
  assignees: readonly Assignee[]
  queue: string | null
} {
  const { instanceId, from, to, revision } = event.payload
  if (
    typeof instanceId !== 'string' ||
    typeof from !== 'string' ||
    typeof to !== 'string' ||
    typeof revision !== 'number'
  ) {
    throw new Error(`events: malformed ${STEP_SENT_BACK} payload at seq ${event.seq}`)
  }
  return {
    instanceId,
    from,
    to,
    revision,
    assignees: readAssignees(event.payload.assignees),
    queue: typeof event.payload.queue === 'string' ? event.payload.queue : null,
  }
}

/** Read the step and holder that a close records and an undo restores (WF-4, WF-5, I4). */
function readStepAndHolder(event: Event): {
  instanceId: string
  step: string
  holder: string | null
} {
  const { instanceId, step, holder } = event.payload
  if (typeof instanceId !== 'string' || typeof step !== 'string') {
    throw new Error(`events: malformed ${event.type} payload at seq ${event.seq}`)
  }
  return { instanceId, step, holder: typeof holder === 'string' ? holder : null }
}

/** Read the assignees that an event records (I13); an absent or malformed list is empty. */
function readAssignees(value: unknown): readonly Assignee[] {
  return Array.isArray(value) ? (value as readonly Assignee[]) : []
}

/** Read a JSON object payload; an absent or malformed value is an empty record. */
function readJsonRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

/** Read one grant from a `config.grant.changed@1` event. */
function readGrant(event: Event): Grant {
  const { principal, scopes, resource } = event.payload
  if (typeof principal !== 'string' || typeof resource !== 'string' || !isStringArray(scopes)) {
    throw new Error(`events: malformed ${GRANT_CHANGE_TYPE} payload at seq ${event.seq}`)
  }
  return { principal, scopes, resource }
}

/** Read one definition change from a `config.definition.changed@1` event (#220). */
function readDefinitionChange(event: Event): { flow: string; definition: FlowDefinition } {
  const { flow, definition } = event.payload
  if (typeof flow !== 'string' || !isRecord(definition)) {
    throw new Error(`events: malformed ${DEFINITION_CHANGED} payload at seq ${event.seq}`)
  }
  return { flow, definition: readStoredDefinition(definition, `event at seq ${event.seq}`) }
}

/** Read one publication from a `config.definition.published@1` event (DF-2). */
function readPublication(event: Event): {
  slug: string
  version: number
  contentHash: string
  definition: FlowDefinition
} {
  const { slug, version, contentHash: hash, definition } = event.payload
  if (
    typeof slug !== 'string' ||
    typeof version !== 'number' ||
    typeof hash !== 'string' ||
    !isRecord(definition)
  ) {
    throw new Error(`events: malformed ${DEFINITION_PUBLISHED} payload at seq ${event.seq}`)
  }
  return {
    slug,
    version,
    contentHash: hash,
    definition: readStoredDefinition(definition, `event at seq ${event.seq}`),
  }
}

/** Read one title change from a `config.flow.title@1` event (#220). */
function readTitleChange(event: Event): { flow: string; title: string } {
  const { flow, title } = event.payload
  if (typeof flow !== 'string' || typeof title !== 'string') {
    throw new Error(`events: malformed ${FLOW_TITLE} payload at seq ${event.seq}`)
  }
  return { flow, title }
}

/** Parse one stored definition through the engine, or name the row that is malformed. */
function readStoredDefinition(value: unknown, label: string): FlowDefinition {
  try {
    return parse(JSON.stringify(value))
  } catch (error) {
    throw new Error(`db: malformed definition in ${label}: ${messageOf(error)}`)
  }
}

/** The version that the current draft would publish as (#220, DF-2). */
async function nextDraftVersion(client: PoolClient, slug: string): Promise<number> {
  const result = await client.query<{ next: number }>(
    'select coalesce(max(version), 0) + 1 as next from flow_versions where slug = $1',
    [slug]
  )
  return Number(result.rows[0].next)
}

/** Whether a value is a JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The message of an unknown error. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Read one profile from an `identity.principal.updated@1` event. */
function readPrincipal(event: Event): Principal {
  const { id, displayName, email, groups } = event.payload
  if (typeof id !== 'string' || typeof displayName !== 'string') {
    throw new Error(`events: malformed ${PRINCIPAL_UPDATED_TYPE} payload at seq ${event.seq}`)
  }
  return {
    id,
    displayName,
    ...(typeof email === 'string' ? { email } : {}),
    groups: isStringArray(groups) ? groups : [],
  }
}

/** Whether a value is an array of strings. */
function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

/** The columns of one session row. */
type SessionRecord = {
  readonly id: string
  readonly principal_id: string
  readonly csrf_token: string
  readonly created_at: string
  readonly expires_at: string
  readonly last_seen_at: string
  readonly revoked_at: string | null
  readonly refresh_token: string | null
}

/** Map one session row, turning the bigint columns into milliseconds. */
function sessionRow(row: SessionRecord): SessionRow {
  return {
    id: row.id,
    principalId: row.principal_id,
    csrfToken: row.csrf_token,
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
    lastSeenAt: Number(row.last_seen_at),
    revokedAt: row.revoked_at === null ? null : Number(row.revoked_at),
    refreshToken: row.refresh_token,
  }
}

/** The migration files, in version order. */
function migrationFiles(): readonly { version: string; path: string }[] {
  const dir = migrationsDirectory()
  return readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => ({ version: name.slice(0, -'.sql'.length), path: `${dir}/${name}` }))
}

/**
 * The migration directory. A source checkout keeps it beside `server/db.ts`;
 * the release image copies `server/migrations` beside `dist/`.
 */
function migrationsDirectory(): string {
  for (const candidate of ['./migrations', '../../server/migrations']) {
    const path = fileURLToPath(new URL(`${candidate}/`, import.meta.url))
    try {
      if (readdirSync(path).length >= 0) return path
    } catch {
      // Try the next layout.
    }
  }
  throw new Error('server: cannot find the migration directory')
}

/** Whether an error is PostgreSQL's "relation does not exist". */
function isMissingTable(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '42P01'
  )
}

// Issue #266, DE-5, I4, D3: the backup and the restore of one store. The log
// is canonical (D3) and every projection folds out of it, so a backup is the
// log plus the two kinds of operational state a rebuild keeps beside it: the
// seed records (DE-4) and the delivery columns of the outbox (SE-1, I3). A
// restore loads that into an empty store and rebuilds the projections, so the
// restored store answers exactly like the one that was backed up. Sessions and
// sign-in attempts expire and are not part of a backup (ADR 0013).

/** One file with its content, as a backup carries it (ADR 0031). */
export type FileBackup = {
  readonly id: string
  readonly instanceId: string
  readonly field: string
  readonly name: string
  readonly type: string
  readonly size: number
  readonly sha256: string
  readonly uploadedBy: string | null
  readonly uploadedAt: number
  /** The bytes in base64; absent when the content was removed. */
  readonly content?: string
}

/**
 * The content of one backup file. Format 2 adds the files and format 3 the
 * agents that events went through, so that an older CoForms, which would lose
 * them, refuses it. A store without either writes 1. The keys of the agents stay
 * out: after a restore each agent needs a new one (ADR 0035).
 */
export type StoreBackup = {
  readonly format: 1 | 2 | 3
  /** The CoForms version that wrote the file. */
  readonly version: string
  /** When the backup was taken, in milliseconds since the epoch. */
  readonly takenAt: number
  readonly events: readonly Event[]
  readonly seedRecords: readonly SeedRecordRow[]
  readonly outboxDelivery: readonly OutboxDelivery[]
  readonly files?: readonly FileBackup[]
  /** Only in the backup of a demo; Keycloak keeps the people of an installation (ID-7). */
  readonly demoDirectory?: DemoDirectoryBackup
}

/** The demo directory, as the backup of a demo carries it (ID-7). */
export type DemoDirectoryBackup = {
  readonly people: readonly {
    readonly id: string
    readonly email: string
    readonly display_name: string
    readonly title: string | null
    readonly manager_id: string | null
    readonly disabled: boolean
  }[]
  readonly groups: readonly { readonly id: string; readonly name: string }[]
  readonly memberships: readonly { readonly group_id: string; readonly person_id: string }[]
}

/** The most file content that one JSON file carries; a larger store needs pg_dump. */
const MAX_BACKUP_FILES = 256 * 1024 * 1024

/** One row of `seed_records`, as a backup carries it (DE-4). */
export type SeedRecordRow = {
  readonly profile: string
  readonly kind: string
  readonly id: string
  readonly createdAt: number
  readonly clearedAt: number | null
}

/** Read everything a backup carries (DE-5). */
export async function exportStore(
  pool: Pool,
  version: string,
  takenAt: number,
  options: { readonly demo?: boolean } = {}
): Promise<StoreBackup> {
  // A backup carries the log, so what waits beside it goes there first (ADR 0022).
  await settleDrafts(pool)
  const client = await pool.connect()
  try {
    await client.query('begin isolation level repeatable read read only')
    const events = await readLogWith(client)
    const seeds = await client.query<{
      profile: string
      kind: string
      id: string
      created_at: string
      cleared_at: string | null
    }>('select profile, kind, id, created_at, cleared_at from seed_records order by 1, 2, 3')
    const outboxDelivery = await readOutboxDelivery(client)
    const demoDirectory = options.demo === true ? await readDemoDirectory(client) : undefined
    const files = await readFileBackup(client)
    await client.query('commit')
    return {
      format: events.some((event) => event.via !== undefined) ? 3 : files.length === 0 ? 1 : 2,
      version,
      takenAt,
      events,
      seedRecords: seeds.rows.map((row) => ({
        profile: row.profile,
        kind: row.kind,
        id: row.id,
        createdAt: Number(row.created_at),
        clearedAt: row.cleared_at === null ? null : Number(row.cleared_at),
      })),
      outboxDelivery,
      ...(demoDirectory === undefined ? {} : { demoDirectory }),
      ...(files.length === 0 ? {} : { files }),
    }
  } catch (error) {
    await client.query('rollback').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

/** Every file with its content, or an error when they do not fit into one JSON file. */
async function readFileBackup(client: PoolClient): Promise<readonly FileBackup[]> {
  const total = await client.query<{ size: string }>(
    'select coalesce(sum(size), 0) as size from files'
  )
  if (Number(total.rows[0]?.size ?? 0) > MAX_BACKUP_FILES) {
    throw new Error(
      'the attached files are too large for one JSON file; back the database up with pg_dump (docs/operations.md)'
    )
  }
  const found = await client.query<{
    id: string
    instance_id: string
    field: string
    name: string
    type: string
    size: string
    sha256: string
    uploaded_by: string | null
    uploaded_at: string
    bytes: Uint8Array | null
  }>('select f.*, c.bytes from files f left join file_contents c on c.id = f.id order by f.id')
  return found.rows.map((row) => ({
    id: row.id,
    instanceId: row.instance_id,
    field: row.field,
    name: row.name,
    type: row.type,
    size: Number(row.size),
    sha256: row.sha256,
    uploadedBy: row.uploaded_by,
    uploadedAt: Number(row.uploaded_at),
    ...(row.bytes === null ? {} : { content: Buffer.from(row.bytes).toString('base64') }),
  }))
}

/**
 * Load a backup into an empty store and rebuild the projections (DE-5). A
 * store that already holds an event refuses the restore: the log is
 * append-only (I4), and two logs do not merge. The events keep their sequence
 * numbers and operation IDs, so every reference by `seq` stays valid.
 */
export async function importStore(pool: Pool, backup: StoreBackup): Promise<number> {
  if (![1, 2, 3].includes(backup.format))
    throw new Error(`unknown backup format ${String(backup.format)}`)
  const client = await pool.connect()
  try {
    await client.query('begin')
    await takeLogTurn(client)
    const existing = await client.query<{ count: string }>('select count(*) as count from events')
    if (Number(existing.rows[0]?.count ?? 0) > 0) {
      throw new Error(
        'the store is not empty: a restore needs an empty log; create a new database and point --database-url at it'
      )
    }
    for (const event of backup.events) {
      await client.query(
        `insert into events (seq, operation_id, type, at, actor, payload, received_at, via)
         overriding system value values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          event.seq,
          event.operationId,
          event.type,
          event.at,
          event.actor ?? null,
          event.payload,
          event.receivedAt ?? null,
          event.via ?? null,
        ]
      )
    }
    await client.query(
      `select setval(pg_get_serial_sequence('events', 'seq'), coalesce(max(seq), 1), max(seq) is not null) from events`
    )
    for (const record of backup.seedRecords) {
      await client.query(
        `insert into seed_records (profile, kind, id, created_at, cleared_at)
         values ($1, $2, $3, $4, $5)
         on conflict (profile, kind, id) do update set created_at = excluded.created_at, cleared_at = excluded.cleared_at`,
        [record.profile, record.kind, record.id, record.createdAt, record.clearedAt]
      )
    }
    if (backup.demoDirectory !== undefined) await writeDemoDirectory(client, backup.demoDirectory)
    for (const file of backup.files ?? []) {
      await client.query(
        `insert into files (id, instance_id, field, name, type, size, sha256, uploaded_by, uploaded_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          file.id,
          file.instanceId,
          file.field,
          file.name,
          file.type,
          file.size,
          file.sha256,
          file.uploadedBy,
          file.uploadedAt,
        ]
      )
      if (file.content !== undefined) {
        await client.query('insert into file_contents (id, bytes) values ($1, $2)', [
          file.id,
          Buffer.from(file.content, 'base64'),
        ])
      }
    }
    // One transaction with the events: a worker never sees the messages of the
    // past without the record of what was sent or suppressed (I3, SE-1).
    const events = await rebuildIn(client, backup.outboxDelivery)
    await client.query('commit')
    return events
  } catch (error) {
    await client.query('rollback').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

/** The people, groups and memberships of a demo store, in the order of the sign-in page (ID-7). */
async function readDemoDirectory(client: PoolClient): Promise<DemoDirectoryBackup> {
  const people = await client.query<DemoDirectoryBackup['people'][number]>(
    'select id, email, display_name, title, manager_id, disabled from demo_people order by position'
  )
  const groups = await client.query<DemoDirectoryBackup['groups'][number]>(
    'select id, name from demo_groups order by position'
  )
  const memberships = await client.query<DemoDirectoryBackup['memberships'][number]>(
    'select group_id, person_id from demo_memberships order by 1, 2'
  )
  return { people: people.rows, groups: groups.rows, memberships: memberships.rows }
}

/** Put the demo directory of a backup in a store and record that the store is a demo (ID-7). */
async function writeDemoDirectory(
  client: PoolClient,
  directory: DemoDirectoryBackup
): Promise<void> {
  await client.query("insert into store_identity (provider) values ('demo') on conflict do nothing")
  for (const person of directory.people) {
    await client.query(
      `insert into demo_people (id, email, display_name, title, manager_id, disabled)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        person.id,
        person.email,
        person.display_name,
        person.title,
        person.manager_id,
        person.disabled,
      ]
    )
  }
  for (const group of directory.groups) {
    await client.query('insert into demo_groups (id, name) values ($1, $2)', [group.id, group.name])
  }
  for (const { group_id, person_id } of directory.memberships) {
    await client.query('insert into demo_memberships (group_id, person_id) values ($1, $2)', [
      group_id,
      person_id,
    ])
  }
}

/** How often a replacement waits again for the requests that still read the old tables. */
const REPLACE_ATTEMPTS = 20

/**
 * Put the tables of another schema of this database in the place of the
 * store's own, in one short transaction (ID-7). A reader sees the old store or
 * the new one. Only a demo is ever replaced: the log of an installation is
 * append-only (I4).
 */
export async function replaceStore(pool: Pool, schema: string): Promise<void> {
  const next = escapeIdentifier(schema)
  for (let attempt = 1; ; attempt += 1) {
    const client = await pool.connect()
    try {
      await client.query('begin')
      await client.query("set local lock_timeout = '500ms'")
      const own = await client.query<{ provider: string; schema: string }>(
        'select provider, current_schema() as schema from store_identity'
      )
      if (own.rows[0]?.provider !== 'demo') throw new Error('only the store of a demo is replaced')
      await takeLogTurn(client)
      const tables = await client.query<{ name: string }>(
        'select tablename as name from pg_tables where schemaname = $1 order by 1',
        [schema]
      )
      const names = tables.rows.map((row) => escapeIdentifier(row.name))
      const live = escapeIdentifier(own.rows[0].schema)
      await client.query(
        `drop table if exists ${names.map((name) => `${live}.${name}`).join(', ')} cascade`
      )
      for (const name of names) {
        await client.query(`alter table ${next}.${name} set schema ${live}`)
      }
      await client.query(`drop schema ${next} cascade`)
      await client.query('select pg_notify($1, $2)', [LOG_CHANNEL, '0'])
      await client.query('commit')
      return
    } catch (error) {
      await client.query('rollback')
      // Deadlock, lock timeout: a request held a table. The next round finds a gap.
      const busy = ['40P01', '55P03'].includes((error as { code?: string }).code ?? '')
      if (!busy || attempt >= REPLACE_ATTEMPTS) throw error
    } finally {
      client.release()
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

/** The log through one client, in order (I4). */
async function readLogWith(client: PoolClient): Promise<readonly Event[]> {
  const result = await client.query<EventRow>(
    'select seq, operation_id, type, at, received_at, actor, via, payload from events order by seq'
  )
  return result.rows.map(eventOf)
}

// Issue #269, SE-1, I3, I14: the messages of an instance and a resend. The
// outbox rows are derived state (I4) and their delivery columns the worker's
// record (SE-1); a resend queues a row again with its attempts reset, and the
// route that calls it records the attributed `mail.resent@1` event.

/** One message of an instance with its delivery status, as the API lists it (SE-1). */
export type MailRow = {
  readonly id: string
  readonly effect: string
  readonly to?: string
  readonly step?: string
  readonly status: string
  readonly attempts: number
  readonly lastError?: string
  readonly createdAt: number
  readonly sentAt?: number
}

/**
 * The messages the engine recorded for one instance, oldest first (SE-1). The
 * ones about a comment for the people who decide need `restricted` (VT-8, I8).
 */
export async function readInstanceMail(
  pool: Pool,
  instanceId: string,
  restricted = false
): Promise<readonly MailRow[]> {
  const result = await pool.query<{
    id: string
    effect: string
    payload: Record<string, unknown>
    status: string
    attempts: number
    last_error: string | null
    created_at: string
    sent_at: string | null
  }>(
    `select id, effect, payload, status, attempts, last_error, created_at, sent_at
     from outbox where instance_id = $1 and effect not like 'connector:%'
       and ($2 or payload->>'audience' is distinct from 'deciders')
     order by created_at, seq, id`,
    [instanceId, restricted]
  )
  return result.rows.map((row) => mailRowOf(row))
}

/** The emails of one event that went out, or are on their way (A2, SE-1). */
export async function readSentMail(pool: Pool, seq: number): Promise<readonly SentMail[]> {
  const result = await pool.query<SentMail>(
    `select effect as operation, payload->>'to' as to from outbox
     where seq = $1 and status in ('sending', 'sent') and effect not like 'connector:%'
       and payload->>'to' is not null`,
    [seq]
  )
  return result.rows
}

/** Whether a message carries a comment for the people who decide only (VT-8, I8). */
export async function isRestrictedMail(pool: Pool, mailId: string): Promise<boolean> {
  const result = await pool.query(
    `select 1 from outbox where id = $1 and payload->>'audience' = 'deciders'`,
    [mailId]
  )
  return (result.rowCount ?? 0) > 0
}

/** Queue one message again with its attempts reset (SE-1); undefined when the row is not the instance's. */
export async function requeueMail(
  pool: Pool,
  instanceId: string,
  mailId: string
): Promise<MailRow | undefined> {
  const result = await pool.query<{
    id: string
    effect: string
    payload: Record<string, unknown>
    status: string
    attempts: number
    last_error: string | null
    created_at: string
    sent_at: string | null
  }>(
    `update outbox
     set status = 'queued', attempts = 0, next_attempt_at = 0, last_error = null
     where id = $1 and instance_id = $2 and effect not like 'connector:%'
       and status not in ('queued', 'sending')
     returning id, effect, payload, status, attempts, last_error, created_at, sent_at`,
    [mailId, instanceId]
  )
  const row = result.rows[0]
  return row === undefined ? undefined : mailRowOf(row)
}

function mailRowOf(row: {
  id: string
  effect: string
  payload: Record<string, unknown>
  status: string
  attempts: number
  last_error: string | null
  created_at: string
  sent_at: string | null
}): MailRow {
  const to = row.payload.target ?? row.payload.to
  const step = row.payload.step
  return {
    id: row.id,
    effect: row.effect,
    ...(typeof to === 'string' ? { to } : {}),
    ...(typeof step === 'string' ? { step } : {}),
    status: row.status,
    attempts: row.attempts,
    ...(row.last_error === null ? {} : { lastError: row.last_error }),
    createdAt: Number(row.created_at),
    ...(row.sent_at === null ? {} : { sentAt: Number(row.sent_at) }),
  }
}
