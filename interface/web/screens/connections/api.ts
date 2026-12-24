// The connections of the server (ADR 0023), in the shapes of docs/connectors.md.
// The generated client names each function by its operation; a server without
// connections has none of them, and then the page says so. This is the only
// file of the screen that knows which functions those are.

import * as client from '../../../client/client.js'
import { Problem, problemOf } from '../../lib/errors.js'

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
export interface Call {
  readonly operation: string
  readonly at: number
  readonly outcome: string
  readonly instanceId?: string
  readonly flow?: string
}
export interface Connection {
  readonly name: string
  readonly kind: string
  readonly purpose?: string
  readonly operations: readonly OperationChoice[]
  readonly definition?: Definition
  readonly secretReady?: boolean
  /** The last ten, the newest first. */
  readonly calls?: readonly Call[]
}
export interface RequestCall {
  readonly id: string
  readonly operation: string
  readonly step?: string
  readonly status: string
  readonly attempts: number
  readonly lastError?: string
  readonly createdAt: number
  readonly sentAt?: number
}
export interface TryAnswer {
  readonly outcome: string
  readonly answer?: unknown
}

interface ConnectorsClient {
  readonly listConnectors: () => Promise<readonly Connection[]>
  readonly tryConnector: (
    body: { readonly params?: Readonly<Record<string, unknown>> },
    connector: string,
    operation: string
  ) => Promise<TryAnswer>
  readonly readInstanceCalls: (instanceId: string) => Promise<readonly RequestCall[]>
  readonly retryInstanceCall: (instanceId: string, callId: string) => Promise<RequestCall>
}
const served = client as unknown as Partial<ConnectorsClient>

function need<K extends keyof ConnectorsClient>(name: K): ConnectorsClient[K] {
  const found = served[name]
  if (found === undefined) throw new Problem('server', 'This server does not offer connections.')
  return found as ConnectorsClient[K]
}

export const listConnections = async (): Promise<readonly Connection[]> => need('listConnectors')()

export const testRead = async (
  connection: string,
  operation: string,
  params: Readonly<Record<string, unknown>>
): Promise<TryAnswer> => need('tryConnector')({ params }, connection, operation)

/**
 * Send a failed call again. The list of a connection says which request made
 * the call; that request holds the call itself, with the key that it keeps.
 */
export async function sendAgain(connection: string, call: Call): Promise<Problem | undefined> {
  try {
    if (call.instanceId === undefined) {
      return new Problem('refused', 'No request made this call, so it cannot be sent again.')
    }
    const failed = (await need('readInstanceCalls')(call.instanceId)).filter(
      (held) => held.status === 'failed' && held.operation === `${connection}.${call.operation}`
    )
    if (failed.length === 0) {
      return new Problem('refused', 'This call was sent again already, or it arrived.')
    }
    for (const held of failed) await need('retryInstanceCall')(call.instanceId, held.id)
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
    await client.appendOperation({
      id: crypto.randomUUID(),
      type: 'config.connector.changed@1',
      at: Date.now(),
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
