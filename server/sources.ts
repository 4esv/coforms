// Issue #79, FM-6, I7, I13, D4: run the connector reads that a form names, and
// those that a dry run reaches (#88, DR-2). Only
// an operation that is declared `read` runs; a failed or refused read supplies
// nothing, so the form shows what the definition holds. Each call is recorded
// with its operation, time and outcome, never with what it answered.

import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { type Connector, callRecord, parseCallName } from '../engine/connector.js'
import type { FlowStep, JsonValue } from '../engine/definition.js'
import type { ActorId } from '../engine/operation.js'
import { type Sources, sourceNames } from '../engine/sources.js'
import { type ConnectorConfig, callConnector, egressOf, readConnectors } from './connectors.js'
import { appendOperation } from './db.js'

/** The reads of one form, for the person who opens or submits it. */
export async function readSources(
  pool: Pool,
  config: ConnectorConfig,
  step: FlowStep | undefined,
  context: { readonly user: ActorId; readonly instanceId?: string }
): Promise<Sources> {
  const names = step === undefined ? [] : sourceNames(step)
  if (step === undefined || names.length === 0) return {}
  const connectors = await readConnectors(pool)
  const answers = await Promise.all(
    names.map(async (name) => {
      // A form never causes a write (I7).
      if (!isRead(connectors, `connector:${name}`)) return []
      let data: JsonValue | undefined
      await runRead(
        pool,
        config,
        connectors,
        {
          operation: `connector:${name}`,
          step: step.key,
          params: { user: context.user },
          instanceId: context.instanceId,
        },
        (answer) => {
          data = answer
        }
      )
      return data === undefined ? [] : [[name, data] as const]
    })
  )
  return Object.fromEntries(answers.flat())
}

/** Make one call that reads and record it (I13). Returns the outcome. */
export async function runRead(
  pool: Pool,
  config: ConnectorConfig,
  connectors: ReadonlyMap<string, Connector>,
  call: {
    readonly operation: string
    /** Absent when an administrator tries the read on the Connections page. */
    readonly step?: string
    readonly params: Readonly<Record<string, JsonValue>>
    readonly instanceId?: string | undefined
  },
  answer?: (data: JsonValue) => void
): Promise<string> {
  const { operation, step, params, instanceId } = call
  const outcome = await callConnector(
    connectors,
    config.connectorSecrets,
    { name: operation, params, idempotencyKey: randomUUID() },
    answer,
    egressOf(config)
  )
  await appendOperation(
    pool,
    callRecord(`read:${randomUUID()}`, {
      ...(instanceId === undefined ? {} : { instanceId }),
      ...(step === undefined ? {} : { step }),
      operation,
      time: Date.now(),
      outcome,
    })
  )
  return outcome
}

/** Whether a call name names a `read` operation of a configured connector. */
export function isRead(connectors: ReadonlyMap<string, Connector>, name: string): boolean {
  const named = parseCallName(name)
  const operation = connectors
    .get(named?.connector ?? '')
    ?.operations.find((candidate) => candidate.name === named?.operation)
  return operation?.access === 'read'
}
