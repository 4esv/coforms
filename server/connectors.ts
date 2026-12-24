// Issue #84, SE-6, I3, I7, ADR 0015: the connector executor. The engine says
// what a connector is (engine/connector.ts); this module calls it, with the
// secret of the installation configuration, a timeout and an idempotency key.
// A call answers one outcome from a short list. A response body, a driver
// message and an error message can all hold a secret, so none of them leaves
// this module.

import { createHmac } from 'node:crypto'
import type { Pool } from 'pg'
import {
  CONNECTOR_CHANGE_TYPE,
  type Connector,
  connectorsOf,
  type HttpConnector,
  type HttpOperation,
  PAGE_PREFIX,
  parseCallName,
  type SqlConnector,
  type SqlOperation,
} from '../engine/connector.js'
import type { JsonValue } from '../engine/definition.js'
import { compileSql } from '../engine/sql.js'
import { SENT_OUTCOME } from '../engine/undo.js'
import type { Config, ConnectorSecret } from './config.js'
import { DEMO_CALLS_NOTHING, type Egress, EgressRefused, send as sendTo } from './egress.js'
import { runSql } from './sql.js'

export type ConnectorSecrets = Readonly<Record<string, ConnectorSecret>>

/** One call: the operation by its outbox name, its parameters and the key that makes a retry safe. */
export type ConnectorRequest = {
  readonly name: string
  readonly params: Readonly<Record<string, unknown>>
  /** The same for every attempt of one side effect (SE-6, I3). */
  readonly idempotencyKey: string
  /** Where this installation stands, for the links that a call sends. */
  readonly publicUrl?: string
}

/** What a caller hands on from the configuration: the secrets, and where a call may go (ADR 0024). */
export type ConnectorConfig = Pick<Config, 'connectorSecrets' | 'connectors' | 'identity'>

/** Where the calls of an installation may go. A demo server makes none (ID-7). */
export function egressOf(config: ConnectorConfig): Egress {
  return {
    privateHosts: config.connectors.privateHosts,
    demo: config.identity.provider === 'demo',
  }
}

/** Without a word from the installation, no private address is called. */
const PUBLIC_ONLY: Egress = { privateHosts: [] }

/** Run one call and answer its outcome: `sent`, or why it did not happen. */
export async function callConnector(
  connectors: ReadonlyMap<string, Connector>,
  secrets: ConnectorSecrets,
  request: ConnectorRequest,
  answer?: (data: JsonValue) => void,
  egress: Egress = PUBLIC_ONLY
): Promise<string> {
  if (egress.demo === true) return DEMO_CALLS_NOTHING
  const named = parseCallName(request.name)
  const connector = named === undefined ? undefined : connectors.get(named.connector)
  if (connector?.kind === 'sql') {
    const query = connector.operations.find((candidate) => candidate.name === named?.operation)
    if (query === undefined) return 'the operation is not configured'
    return callSql(connector, query, secrets, request, answer)
  }
  const operation = connector?.operations.find((candidate) => candidate.name === named?.operation)
  if (connector === undefined || operation === undefined) return 'the operation is not configured'
  return callHttp(connector, operation, secrets, request, answer, egress)
}

/** Run a named query with its parameters bound (SE-7). */
async function callSql(
  connector: SqlConnector,
  operation: SqlOperation,
  secrets: ConnectorSecrets,
  request: ConnectorRequest,
  answer: ((data: JsonValue) => void) | undefined
): Promise<string> {
  const secret = secrets[connector.secret]
  if (secret === undefined) return 'the secret is not configured'
  const protocols = connector.dialect === 'postgres' ? ['postgres:', 'postgresql:'] : ['sqlserver:']
  if (!('url' in secret) || !protocols.includes(new URL(secret.url).protocol)) {
    return 'the secret is not for this destination'
  }
  const sql = compileSql(operation.query, connector.dialect)
  // `:idempotency_key` lets a write refuse to happen twice (I3).
  const params = { ...request.params, idempotency_key: request.idempotencyKey }
  if (!sql.params.every((name) => Object.hasOwn(params, name))) return 'a parameter is missing'
  const failed = await runSql({
    dialect: connector.dialect,
    url: secret.url,
    text: sql.text,
    values: sql.params.map((name) => params[name as keyof typeof params]),
    access: operation.access,
    timeoutMs: operation.timeoutMs,
    ...(answer === undefined ? {} : { answer }),
  })
  return failed ?? SENT_OUTCOME
}

async function callHttp(
  connector: HttpConnector,
  operation: HttpOperation,
  secrets: ConnectorSecrets,
  request: ConnectorRequest,
  answer: ((data: JsonValue) => void) | undefined,
  egress: Egress
): Promise<string> {
  const headers = new Headers({ 'idempotency-key': request.idempotencyKey })
  let base = connector.url
  let signingKey: string | undefined
  if (connector.secret !== undefined) {
    const secret = secrets[connector.secret]
    if (secret === undefined) return 'the secret is not configured'
    if (!('origin' in secret)) return 'the secret is not for this destination'
    // The installation names the one origin a secret may go to, so changing a
    // connector's URL cannot send the secret somewhere else (ADR 0015).
    if (new URL(connector.url).origin !== new URL(secret.origin).origin) {
      return 'the secret is not for this destination'
    }
    try {
      if (secret.authorization !== undefined) headers.set('authorization', secret.authorization)
    } catch {
      return 'the secret is not a header value'
    }
    // A chat webhook's address is its secret: the log holds only its origin.
    if (secret.path !== undefined) base = `${base}${secret.path}`
    signingKey = secret.signingKey
  }
  // The installation chose the origin of a secret itself, so it may be inside.
  const url = new URL(connector.url)
  const trusted =
    connector.secret === undefined
      ? egress
      : {
          ...egress,
          privateHosts: [...egress.privateHosts, url.hostname.replace(/^\[|\]$/g, '')],
        }
  const path = base !== connector.url && operation.path === '/' ? '' : operation.path
  return send(
    new URL(`${base}${path}`),
    operation,
    { headers, ...(signingKey === undefined ? {} : { signingKey }) },
    withLinks(request.params, request.publicUrl),
    answer,
    trusted
  )
}

/** The parameters with the public address in the links that the engine wrote. */
function withLinks(
  params: Readonly<Record<string, unknown>>,
  publicUrl: string | undefined
): Readonly<Record<string, unknown>> {
  if (publicUrl === undefined) return params
  const page = `${publicUrl.replace(/\/+$/, '')}/?`
  return Object.fromEntries(
    Object.entries(params).map(([name, value]) => [
      name,
      typeof value === 'string' ? value.replaceAll(PAGE_PREFIX, page) : value,
    ])
  )
}

/**
 * The signature of a request (ADR 0023): `t` is the time in seconds and `v1`
 * the HMAC-SHA-256 of `<t>.<body>` in hex, so a receiver can also refuse an
 * old request that somebody sends again.
 */
export function signatureOf(key: string, body: string, seconds: number): string {
  const mac = createHmac('sha256', key).update(`${seconds}.${body}`).digest('hex')
  return `t=${seconds},v1=${mac}`
}

async function send(
  url: URL,
  operation: HttpOperation,
  secured: { readonly headers: Headers; readonly signingKey?: string },
  params: Readonly<Record<string, unknown>>,
  answer: ((data: JsonValue) => void) | undefined,
  egress: Egress
): Promise<string> {
  const { headers, signingKey } = secured
  let body: string | undefined
  if (operation.method === 'GET' || operation.method === 'DELETE') {
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, typeof value === 'string' ? value : JSON.stringify(value))
    }
  } else {
    headers.set('content-type', 'application/json')
    body = JSON.stringify(params)
  }
  if (signingKey !== undefined) {
    // A request without a body signs its path and query.
    const seconds = Math.floor(Date.now() / 1000)
    headers.set(
      'x-coforms-signature',
      signatureOf(signingKey, body ?? `${url.pathname}${url.search}`, seconds)
    )
  }
  try {
    // A redirect could carry the request, and its secret, to another place, so
    // none is followed.
    const response = await sendTo(
      url,
      {
        method: operation.method,
        headers,
        body,
        signal: AbortSignal.timeout(operation.timeoutMs),
      },
      egress
    )
    const status = response.statusCode ?? 0
    const ok = status >= 200 && status < 300
    if (!ok || answer === undefined) {
      response.on('error', () => undefined).destroy()
      return ok ? SENT_OUTCOME : `http ${status}`
    }
    const data = await readJson(response)
    if (data === undefined) return 'the answer is not JSON of at most 1 MB'
    answer(data)
    return SENT_OUTCOME
  } catch (error) {
    if (error instanceof EgressRefused) return error.message
    return isTimeout(error) ? 'timeout' : 'unreachable'
  }
}

/** The client wraps the reason of the signal in an error of its own. */
function isTimeout(error: unknown): boolean {
  return (
    error instanceof Error &&
    [error, error.cause].some((e) => (e as Error)?.name === 'TimeoutError')
  )
}

/** The largest answer of a read that the server takes. */
const MAX_ANSWER_BYTES = 1_000_000

async function readJson(response: AsyncIterable<Uint8Array>): Promise<JsonValue | undefined> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response) {
    size += chunk.byteLength
    // Leaving the loop cancels the rest of the body.
    if (size > MAX_ANSWER_BYTES) return undefined
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as JsonValue
  } catch {
    return undefined
  }
}

/** The connectors that the log configures now. */
export async function readConnectors(pool: Pool): Promise<ReadonlyMap<string, Connector>> {
  const result = await pool.query<{ payload: Record<string, unknown> }>(
    'select payload from events where type = $1 order by seq',
    [CONNECTOR_CHANGE_TYPE]
  )
  return connectorsOf(
    result.rows.map((row, index) => ({
      seq: index + 1,
      operationId: String(index),
      type: CONNECTOR_CHANGE_TYPE,
      at: 0,
      payload: row.payload,
    }))
  )
}
