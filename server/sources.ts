// Issue #79, FM-6, I7, I13, D4: run the connector reads that a form names. Only
// an operation that is declared `read` runs; a failed or refused read supplies
// nothing, so the form shows what the definition holds. Each call is recorded
// with its operation, time and outcome, never with what it answered.

import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { callRecord, parseCallName } from '../engine/connector.js'
import type { FlowStep, JsonValue } from '../engine/definition.js'
import type { ActorId } from '../engine/operation.js'
import { type Sources, sourceNames } from '../engine/sources.js'
import { type ConnectorSecrets, callConnector, readConnectors } from './connectors.js'
import { appendOperation } from './db.js'

/** The reads of one form, for the person who opens or submits it. */
export async function readSources(
  pool: Pool,
  secrets: ConnectorSecrets,
  step: FlowStep | undefined,
  context: { readonly user: ActorId; readonly instanceId?: string }
): Promise<Sources> {
  const names = step === undefined ? [] : sourceNames(step)
  if (step === undefined || names.length === 0) return {}
  const connectors = await readConnectors(pool)
  const answers = await Promise.all(
    names.map(async (name) => {
      const named = parseCallName(`connector:${name}`)
      const operation = connectors
        .get(named?.connector ?? '')
        ?.operations.find((candidate) => candidate.name === named?.operation)
      // A form never causes a write (I7).
      if (operation?.access !== 'read') return []
      let data: JsonValue | undefined
      const outcome = await callConnector(
        connectors,
        secrets,
        {
          name: `connector:${name}`,
          params: { user: context.user },
          idempotencyKey: randomUUID(),
        },
        (answer) => {
          data = answer
        }
      )
      await appendOperation(
        pool,
        callRecord(`read:${randomUUID()}`, {
          instanceId: context.instanceId,
          step: step.key,
          operation: `connector:${name}`,
          time: Date.now(),
          outcome,
        })
      )
      return data === undefined ? [] : [[name, data] as const]
    })
  )
  return Object.fromEntries(answers.flat())
}
