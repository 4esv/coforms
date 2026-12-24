// The connections of the server (ADR 0023), in the shapes of docs/connectors.md.
// The shapes that the definition of a connection has, and the calls about one.

import {
  appendOperation,
  type ConnectorCall as Call,
  type ConnectorTryAnswer,
  type Connection as Listed,
  listConnectors,
  readInstanceCalls,
  retryInstanceCall,
  tryConnector,
} from '../../../client/client.js'
import { Problem, problemOf } from '../../lib/errors.js'
import { operationId, operationTime } from '../../lib/sources.js'

export type { Call }

export interface HttpOperation {
  readonly name: string
  readonly access?: 'read' | 'write'
  readonly method: string
  readonly path: string
  readonly params?: readonly string[]
  readonly timeoutMs?: number
}
export interface HttpDefinition {
  readonly kind: 'http'
  readonly purpose?: string
  readonly url: string
  /** The name of the secret. The value is in the configuration of the server and never here. */
  readonly secret?: string
  readonly operations: readonly HttpOperation[]
}
export interface SqlDefinition {
  readonly kind: 'sql'
  readonly purpose?: string
  readonly dialect: string
  readonly secret: string
  readonly operations: readonly {
    readonly name: string
    readonly access?: 'read' | 'write'
    readonly query: string
  }[]
}
export type Definition = HttpDefinition | SqlDefinition

export interface OperationChoice {
  readonly name: string
  readonly access: 'read' | 'write'
  readonly parameters: readonly string[]
}
export interface Connection extends Omit<Listed, 'operations' | 'definition'> {
  readonly operations: readonly OperationChoice[]
  readonly definition?: Definition
}
export interface TryAnswer extends Omit<ConnectorTryAnswer, 'answer'> {
  readonly answer?: unknown
}

export const listConnections = async (): Promise<readonly Connection[]> =>
  (await listConnectors()) as unknown as readonly Connection[]

export const testRead = (
  connection: string,
  operation: string,
  params: Readonly<Record<string, unknown>>
): Promise<TryAnswer> => tryConnector({ params }, connection, operation)

/**
 * Send a failed call again. The list of a connection says which request made
 * the call; that request holds the call itself, with the key that it keeps.
 */
export async function sendAgain(connection: string, call: Call): Promise<Problem | undefined> {
  try {
    if (call.instanceId === undefined) {
      return new Problem('refused', 'No request made this call, so it cannot be sent again.')
    }
    const failed = (await readInstanceCalls(call.instanceId)).filter(
      (held) => held.status === 'failed' && held.operation === `${connection}.${call.operation}`
    )
    if (failed.length === 0) {
      return new Problem('refused', 'This call was sent again already, or it arrived.')
    }
    for (const held of failed) await retryInstanceCall(call.instanceId, held.id)
    return undefined
  } catch (error: unknown) {
    return problemOf(error)
  }
}

/** Set up, change or remove a connection: one operation on the log (I14). */
export async function changeConnection(
  actor: string,
  connector: string,
  definition: HttpDefinition | undefined
): Promise<Problem | undefined> {
  try {
    await appendOperation({
      id: operationId(),
      type: 'config.connector.changed@1',
      at: operationTime(),
      actor,
      payload:
        definition === undefined
          ? { connector, change: 'removed' }
          : { connector, change: 'configured', definition },
    })
    return undefined
  } catch (error: unknown) {
    return problemOf(error)
  }
}
