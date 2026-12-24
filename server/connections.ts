// SE-6, SE-7, I8, I13, ADR 0023: the connectors as people see them. A holder of
// `org.connectors` reads each connector with its last calls; a person who may
// build a form reads only the names to choose from. A secret is one word here:
// configured or not. The calls of one submission are its outbox rows.

import type { Pool } from 'pg'
import {
  type Connector,
  type HttpOperation,
  parseCallName,
  type SqlOperation,
} from '../engine/connector.js'
import { compileSql } from '../engine/sql.js'
import { type ConnectorSecrets, readConnectors } from './connectors.js'

/** How many calls the page shows for one connector. */
const LAST_CALLS = 10

/** One recorded call: what ran, when, for which submission, and how it ended. */
export type RecordedCall = {
  readonly operation: string
  readonly at: number
  readonly outcome: string
  readonly instanceId?: string
  readonly flow?: string
}

/** The name, the access and the parameters of one operation: what a builder chooses from. */
function choiceOf(connector: Connector, operation: HttpOperation | SqlOperation) {
  const parameters =
    connector.kind === 'sql'
      ? compileSql((operation as SqlOperation).query, connector.dialect).params.filter(
          (name) => name !== 'idempotency_key'
        )
      : ((operation as HttpOperation).params ?? [])
  return { name: operation.name, access: operation.access, parameters: [...parameters] }
}

/** Every connector by name; `full` adds the definition, the secret's state and the last calls. */
export async function connectionsOf(pool: Pool, secrets: ConnectorSecrets, full: boolean) {
  const connectors = [...(await readConnectors(pool)).values()]
  const calls = full ? await lastCalls(pool) : new Map<string, readonly RecordedCall[]>()
  return connectors
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .map((connector) => {
      const { name, ...definition } = connector
      const { kind, purpose, secret, operations } = definition
      return {
        name,
        kind,
        ...(purpose === undefined ? {} : { purpose }),
        operations: operations.map((operation) => choiceOf(connector, operation)),
        ...(full
          ? {
              definition,
              secretReady: secret === undefined || secrets[secret] !== undefined,
              calls: calls.get(name) ?? [],
            }
          : {}),
      }
    })
}

/** The last calls of each connector, newest first (I13). */
async function lastCalls(pool: Pool): Promise<ReadonlyMap<string, readonly RecordedCall[]>> {
  const result = await pool.query<{
    operation: string
    at: string
    outcome: string
    instance: string | null
    flow: string | null
  }>(
    `select c.operation, c.at, c.outcome, c.instance, i.flow_slug as flow
     from (
       select payload->>'operation' as operation, at, payload->>'outcome' as outcome,
              payload->>'instanceId' as instance, seq,
              row_number() over (
                partition by split_part(payload->>'operation', '.', 1) order by seq desc
              ) as place
       from events where type = 'connector.called@1'
     ) c left join instances i on i.id = c.instance
     where c.place <= $1 order by c.seq desc`,
    [LAST_CALLS]
  )
  const calls = new Map<string, RecordedCall[]>()
  for (const row of result.rows) {
    const named = parseCallName(row.operation)
    if (named === undefined) continue
    const held = calls.get(named.connector) ?? []
    calls.set(named.connector, held)
    held.push({
      operation: named.operation,
      at: Number(row.at),
      outcome: row.outcome,
      ...(row.instance === null ? {} : { instanceId: row.instance }),
      ...(row.flow === null ? {} : { flow: row.flow }),
    })
  }
  return calls
}

/** One call that a submission caused, with what became of it. */
export type InstanceCall = {
  readonly id: string
  readonly operation: string
  readonly step?: string
  readonly status: string
  readonly attempts: number
  readonly lastError?: string
  readonly createdAt: number
  readonly sentAt?: number
}

const CALL_COLUMNS = `o.id, o.effect, o.payload->>'step' as step, o.status, o.attempts,
  o.last_error, o.created_at, o.sent_at`

type CallRow = {
  id: string
  effect: string
  step: string | null
  status: string
  attempts: number
  last_error: string | null
  created_at: string
  sent_at: string | null
}

function callOf(row: CallRow): InstanceCall {
  return {
    id: row.id,
    operation: row.effect.replace(/^connector:/, ''),
    ...(row.step === null ? {} : { step: row.step }),
    status: row.status,
    attempts: row.attempts,
    ...(row.last_error === null ? {} : { lastError: row.last_error }),
    createdAt: Number(row.created_at),
    ...(row.sent_at === null ? {} : { sentAt: Number(row.sent_at) }),
  }
}

/** A call of an undone event never runs, so it is not one that waits (A2, S16). */
const NOT_UNDONE = `(o.status = 'sent' or not exists (
  select 1 from events u where u.type = 'event.undone@1' and u.payload->>'eventId' = o.seq::text))`

/** The calls that one submission caused, oldest first. */
export async function instanceCalls(
  pool: Pool,
  instanceId: string
): Promise<readonly InstanceCall[]> {
  const result = await pool.query<CallRow>(
    `select ${CALL_COLUMNS} from outbox o
     where o.instance_id = $1 and o.effect like 'connector:%' and ${NOT_UNDONE}
     order by o.created_at, o.seq, o.id`,
    [instanceId]
  )
  return result.rows.map(callOf)
}

/**
 * Queue a call that failed once more, with its attempts counted from zero. It
 * keeps its id, so it keeps its idempotency key (I3). A call that arrived, or
 * that still runs, answers undefined: nothing goes out twice.
 */
export async function requeueCall(
  pool: Pool,
  instanceId: string,
  callId: string
): Promise<InstanceCall | undefined> {
  const result = await pool.query<CallRow>(
    `update outbox o
     set status = 'queued', attempts = 0, next_attempt_at = 0, last_error = null
     where o.id = $1 and o.instance_id = $2 and o.effect like 'connector:%'
       and o.status = 'failed' and ${NOT_UNDONE}
     returning ${CALL_COLUMNS}`,
    [callId, instanceId]
  )
  const row = result.rows[0]
  return row === undefined ? undefined : callOf(row)
}
