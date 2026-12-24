// Issue #84, SE-6, I3, I6, I7, I14, D4: the connector model. A connector is
// configuration on the log: where a system is, the name of the secret that
// opens it, and the operations that CoForms may call. The secret itself is
// never part of it; it lives in the installation configuration (ADR 0015), so
// no event, API answer or log line can carry one. This module decides what a
// valid connector is and who may configure one. It calls nothing: the executor
// (server/connectors.ts) does the calls.

import { authorize, type Grant } from './authorize.js'
import { submissionNumber } from './board.js'
import { type ConditionData, evaluate } from './condition.js'
import { configOperation, configType } from './config.js'
import type { FlowStep } from './definition.js'
import type { ActorId, Log, Operation, OperationDeps } from './operation.js'
import type { OutboxEntry } from './outbox.js'
import { requestNumbers } from './request.js'
import { compileSql, isPlainSelect, SQL_DIALECTS, type SqlDialect } from './sql.js'

/** The event type of a connector configuration change (I14). */
export const CONNECTOR_CHANGE_TYPE = configType('connector')

/** The event type of a recorded connector call (I13). */
const CALL_TYPE = 'connector.called@1'

/** Whether an operation only reads, or changes the other system (D4, I7). */
export type Access = 'read' | 'write'

/** The methods an HTTP operation may use. */
export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

export type HttpMethod = (typeof HTTP_METHODS)[number]

/** The timeout of an operation that sets none, in milliseconds (SE-6). */
export const DEFAULT_TIMEOUT_MS = 10_000

/** The longest timeout an operation may set, in milliseconds. */
export const MAX_TIMEOUT_MS = 60_000

export type HttpOperation = {
  readonly name: string
  /** `write` unless the definition declares `read` (D4). */
  readonly access: Access
  readonly method: HttpMethod
  /** Appended to the connector's URL. */
  readonly path: string
  /** The names of the parameters it takes, for whoever maps a form to them. */
  readonly params?: readonly string[]
  readonly timeoutMs: number
}

export type SqlOperation = {
  readonly name: string
  /** `write` unless the definition declares `read` (D4). */
  readonly access: Access
  /** The SQL, with a `:name` placeholder for each parameter (SE-7). */
  readonly query: string
  readonly timeoutMs: number
}

export type HttpConnector = {
  readonly name: string
  /** What the connector is for, in the words of the administrator. */
  readonly purpose?: string
  readonly kind: 'http'
  readonly url: string
  /** The name of a secret in the installation configuration, never its value. */
  readonly secret?: string
  readonly operations: readonly HttpOperation[]
}

export type SqlConnector = {
  readonly name: string
  readonly purpose?: string
  readonly kind: 'sql'
  readonly dialect: SqlDialect
  /** The secret that holds the database URL, with its user and password. */
  readonly secret: string
  readonly operations: readonly SqlOperation[]
}

export type Connector = HttpConnector | SqlConnector

/** A refused connector definition. The message names the path and never echoes a value. */
export class ConnectorRefused extends Error {
  readonly status: 400 | 403

  constructor(message: string, status: 400 | 403 = 400) {
    super(message)
    this.status = status
  }
}

const CONNECTOR_NAME = /^[a-z][a-z0-9-]{0,62}$/
const OPERATION_NAME = /^[a-z][a-z0-9_-]{0,62}$/
const PARAMETER_NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,62}$/

/**
 * Read one connector definition. The keys are closed: an unknown key is
 * refused, so a password that somebody adds to a definition never reaches the
 * log.
 */
export function parseConnector(name: unknown, value: unknown): Connector {
  if (typeof name !== 'string' || !CONNECTOR_NAME.test(name)) {
    throw new ConnectorRefused('connector: a name is lower-case letters, digits and hyphens')
  }
  const kind = (value as { readonly kind?: unknown } | null | undefined)?.kind
  if (kind === 'sql') return parseSqlConnector(name, value)
  const source = closed(value, 'definition', ['kind', 'purpose', 'url', 'secret', 'operations'])
  if (source.kind !== 'http') {
    throw new ConnectorRefused("definition.kind: the kind must be 'http' or 'sql'")
  }
  const url = parseUrl(source.url)
  const secret = source.secret === undefined ? undefined : parseSecretName(source.secret)
  const operations = parseOperations(source.operations, parseHttpOperation)
  return {
    name,
    ...parsePurpose(source.purpose),
    kind: 'http',
    url,
    ...(secret === undefined ? {} : { secret }),
    operations,
  }
}

function parseSqlConnector(name: string, value: unknown): SqlConnector {
  const source = closed(value, 'definition', ['kind', 'purpose', 'dialect', 'secret', 'operations'])
  const dialect = SQL_DIALECTS.find((candidate) => candidate === source.dialect)
  if (dialect === undefined) {
    throw new ConnectorRefused(
      `definition.dialect: the dialect is one of ${SQL_DIALECTS.join(', ')}`
    )
  }
  const secret = parseSecretName(source.secret)
  const operations = parseOperations(source.operations, (operation, path) =>
    parseSqlOperation(operation, path, dialect)
  )
  return {
    name,
    ...parsePurpose(source.purpose),
    kind: 'sql',
    dialect,
    secret,
    operations,
  }
}

function parsePurpose(value: unknown): { readonly purpose?: string } {
  if (value === undefined) return {}
  if (typeof value !== 'string' || value.trim() === '' || value.length > 200) {
    throw new ConnectorRefused('definition.purpose: say in 1 to 200 characters what it is for')
  }
  return { purpose: value.trim() }
}

function parseSecretName(value: unknown): string {
  if (typeof value !== 'string' || !CONNECTOR_NAME.test(value)) {
    throw new ConnectorRefused('definition.secret: name a secret of the installation configuration')
  }
  return value
}

function parseOperations<T extends { readonly name: string }>(
  value: unknown,
  parseOne: (operation: unknown, path: string) => T
): readonly T[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ConnectorRefused('definition.operations: a connector needs at least one operation')
  }
  const operations = value.map((operation, index) =>
    parseOne(operation, `definition.operations[${index}]`)
  )
  if (new Set(operations.map((operation) => operation.name)).size !== operations.length) {
    throw new ConnectorRefused('definition.operations: two operations have the same name')
  }
  return operations
}

function parseUrl(value: unknown): string {
  const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : undefined
  if (url === undefined || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
    throw new ConnectorRefused('definition.url: the URL must be an http or https URL')
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw new ConnectorRefused(
      'definition.url: the URL holds no user, password, query or fragment; put a secret in the installation configuration'
    )
  }
  return url.href.replace(/\/+$/, '')
}

function parseHttpOperation(value: unknown, path: string): HttpOperation {
  const source = closed(value, path, ['name', 'access', 'method', 'path', 'params', 'timeoutMs'])
  const { name, access, timeoutMs } = parseOperation(source, path)
  const method = HTTP_METHODS.find((candidate) => candidate === source.method)
  if (method === undefined) {
    throw new ConnectorRefused(`${path}.method: the method is one of ${HTTP_METHODS.join(', ')}`)
  }
  const route = source.path
  if (typeof route !== 'string' || !route.startsWith('/') || /[?#\s\\]/.test(route)) {
    throw new ConnectorRefused(`${path}.path: a path starts with / and holds no query or fragment`)
  }
  const params = source.params
  if (
    params !== undefined &&
    !(
      Array.isArray(params) &&
      params.length <= 50 &&
      params.every((entry) => typeof entry === 'string' && PARAMETER_NAME.test(entry)) &&
      new Set(params).size === params.length
    )
  ) {
    throw new ConnectorRefused(
      `${path}.params: list each parameter once; a name is letters, digits, _, . and -`
    )
  }
  return {
    name,
    access,
    method,
    path: route,
    ...(params === undefined || params.length === 0 ? {} : { params: params as string[] }),
    timeoutMs,
  }
}

function parseSqlOperation(value: unknown, path: string, dialect: SqlDialect): SqlOperation {
  const source = closed(value, path, ['name', 'access', 'query', 'timeoutMs'])
  const { name, access, timeoutMs } = parseOperation(source, path)
  const query = source.query
  if (typeof query !== 'string' || query.trim() === '') {
    throw new ConnectorRefused(`${path}.query: a query is required`)
  }
  let compiled: ReturnType<typeof compileSql>
  try {
    compiled = compileSql(query, dialect)
  } catch (error) {
    throw new ConnectorRefused(`${path}.query: ${(error as Error).message}`)
  }
  if (access === 'read' && dialect === 'sqlserver' && !isPlainSelect(compiled)) {
    throw new ConnectorRefused(`${path}.query: a read query is one SELECT that changes nothing`)
  }
  return { name, access, query, timeoutMs }
}

/** The parts that every operation has: its name, its access and its timeout. */
function parseOperation(
  source: Record<string, unknown>,
  path: string
): { readonly name: string; readonly access: Access; readonly timeoutMs: number } {
  const name = source.name
  if (typeof name !== 'string' || !OPERATION_NAME.test(name)) {
    throw new ConnectorRefused(`${path}.name: a name is lower-case letters, digits, _ and -`)
  }
  // D4: an operation that declares nothing is a write.
  const access = source.access ?? 'write'
  if (access !== 'read' && access !== 'write') {
    throw new ConnectorRefused(`${path}.access: the access is 'read' or 'write'`)
  }
  const timeoutMs = source.timeoutMs ?? DEFAULT_TIMEOUT_MS
  if (
    typeof timeoutMs !== 'number' ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > MAX_TIMEOUT_MS
  ) {
    throw new ConnectorRefused(`${path}.timeoutMs: a timeout is 1 to ${MAX_TIMEOUT_MS} ms`)
  }
  return { name, access, timeoutMs }
}

function closed(value: unknown, path: string, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ConnectorRefused(`${path}: an object is required`)
  }
  const unknown = Object.keys(value).find((key) => !keys.includes(key))
  if (unknown !== undefined) {
    throw new ConnectorRefused(`${path}.${unknown}: the key is not part of a connector`)
  }
  return value as Record<string, unknown>
}

/** One change of a connector, as a person asks for it. */
export type ConnectorChange = {
  readonly connector: unknown
  readonly change: unknown
  readonly definition?: unknown
}

/**
 * The operation that configures or removes a connector (SE-6, I14). It needs
 * `org.connectors` on `org`, and it records the parsed definition, so the log
 * holds every declared access and timeout.
 */
export function changeConnector(
  request: ConnectorChange,
  actor: ActorId,
  grants: readonly Grant[],
  deps: OperationDeps
): Operation {
  if (!authorize(grants, 'org.connectors', 'org')) {
    throw new ConnectorRefused(`connector: ${actor} lacks org.connectors (SE-6)`, 403)
  }
  const { connector, change } = request
  if (change === 'removed') {
    if (typeof connector !== 'string' || !CONNECTOR_NAME.test(connector)) {
      throw new ConnectorRefused('connector: name the connector to remove')
    }
    return configOperation({ kind: 'connector', actor, payload: { connector, change } }, deps)
  }
  if (change !== 'configured') {
    throw new ConnectorRefused("connector: the change is 'configured' or 'removed'")
  }
  const { name, ...definition } = parseConnector(connector, request.definition)
  return configOperation(
    { kind: 'connector', actor, payload: { connector: name, change, definition } },
    deps
  )
}

/** The connectors that the log configures, by name (I4). The last change wins. */
export function connectorsOf(log: Log): ReadonlyMap<string, Connector> {
  const connectors = new Map<string, Connector>()
  for (const event of log) {
    if (event.type !== CONNECTOR_CHANGE_TYPE) continue
    const { connector, change, definition } = event.payload
    if (typeof connector !== 'string') continue
    if (change === 'removed') connectors.delete(connector)
    else connectors.set(connector, parseConnector(connector, definition))
  }
  return connectors
}

/**
 * How the engine writes the address of a page: it knows the page and not where
 * the installation stands. The executor puts the public URL in its place.
 */
export const PAGE_PREFIX = 'coforms:/?'

/** The prefix that marks an outbox entry as a connector call. */
const OUTBOX_PREFIX = 'connector:'

/** The name of one operation in the outbox and in a call record. */
export function callName(connector: string, operation: string): string {
  return `${OUTBOX_PREFIX}${connector}.${operation}`
}

/** The connector and operation that an outbox entry calls, or undefined for another effect. */
export function parseCallName(
  name: string
): { readonly connector: string; readonly operation: string } | undefined {
  if (!name.startsWith(OUTBOX_PREFIX)) return undefined
  const [connector, operation, ...rest] = name.slice(OUTBOX_PREFIX.length).split('.')
  if (!connector || !operation || rest.length > 0) return undefined
  return { connector, operation }
}

/**
 * The outbox entries of the calls that a step makes when it completes (SE-7,
 * I2). Each parameter is a JSON Logic expression over the instance's values and
 * the `context` root: the step, its outcome, the person, and which submission
 * of which form it is. A parameter that reads data the instance does not have is
 * left out, so the call records that it is missing and no person's step fails.
 */
export function callEntries(
  step: FlowStep,
  context: {
    readonly instanceId: string | undefined
    readonly values: ConditionData
    readonly user: ActorId
    readonly outcome?: string
    /** The slug of the flow. */
    readonly form?: string
    /** The log, which gives the request its number (ADR 0026). */
    readonly log?: Log
  }
): readonly OutboxEntry[] {
  if (step.calls === undefined) return []
  const { instanceId, values, user, outcome, form, log = [] } = context
  const data = {
    ...values,
    context: {
      step: step.key,
      user,
      // The request form has one way to complete.
      outcome: outcome ?? 'submit',
      ...(form === undefined ? {} : { form }),
      ...(instanceId === undefined
        ? {}
        : {
            submission: instanceId,
            number: requestNumbers(log).get(instanceId) ?? submissionNumber(instanceId),
            ...(form === undefined
              ? {}
              : {
                  link: `${PAGE_PREFIX}${new URLSearchParams({ flow: form, instance: instanceId })}`,
                }),
          }),
    },
  }
  return (step.calls ?? [])
    .filter(
      (call) =>
        call.outcomes === undefined || (outcome !== undefined && call.outcomes.includes(outcome))
    )
    .map((call) => ({
      operation: `${OUTBOX_PREFIX}${call.operation}`,
      target: call.operation.split('.')[0] as string,
      payload: {
        ...(instanceId === undefined ? {} : { instanceId }),
        step: step.key,
        params: Object.fromEntries(
          Object.entries(call.params ?? {}).flatMap(([name, expression]) => {
            try {
              return [[name, evaluate(expression, data)]]
            } catch {
              return []
            }
          })
        ),
      },
    }))
}

/** The record of one call (I13): the operation, the time and the outcome, never a body. */
export function callRecord(
  id: string,
  call: {
    readonly instanceId?: string
    readonly step?: string
    readonly operation: string
    readonly time: number
    readonly outcome: string
  }
): Operation {
  const { instanceId, step, operation, time, outcome } = call
  return {
    id,
    type: CALL_TYPE,
    at: time,
    payload: {
      ...(instanceId === undefined ? {} : { instanceId }),
      ...(step === undefined ? {} : { step }),
      operation,
      time,
      outcome,
    },
  }
}
