// Issue #85, SE-7, I6: run one compiled query on PostgreSQL or SQL Server. The
// values travel as bound parameters, never inside the text. A read runs in a
// transaction that is rolled back (read only on PostgreSQL), so it changes
// nothing; a write commits. A failure is a short outcome: a driver message can
// hold the URL or a value, so it never leaves this module.

import pg from 'pg'
import { Connection, Request, TYPES } from 'tedious'
import type { Access } from '../engine/connector.js'
import type { JsonValue } from '../engine/definition.js'
import type { SqlDialect } from '../engine/sql.js'

export type SqlRun = {
  readonly dialect: SqlDialect
  /** The database URL with its user and password, from the configuration. */
  readonly url: string
  readonly text: string
  /** One value per position: `$1` or `@p1` first. */
  readonly values: readonly unknown[]
  readonly access: Access
  readonly timeoutMs: number
  /** Takes the rows of a read, each as its columns in order (FM-6). */
  readonly answer?: (rows: JsonValue) => void
}

/** The most rows that a read answers. */
const MAX_ROWS = 1000

/** Rows as JSON values: a date becomes its text. */
function rowsAsJson(rows: readonly unknown[]): JsonValue {
  return JSON.parse(JSON.stringify(rows.slice(0, MAX_ROWS))) as JsonValue
}

/** Run one query and answer `undefined`, or why it did not happen. */
export async function runSql(run: SqlRun): Promise<string | undefined> {
  return run.dialect === 'postgres' ? runPostgres(run) : runSqlServer(run)
}

async function runPostgres(run: SqlRun): Promise<string | undefined> {
  let client: pg.Client | undefined
  try {
    client = new pg.Client({
      connectionString: run.url,
      connectionTimeoutMillis: run.timeoutMs,
      statement_timeout: run.timeoutMs,
      // The server cancels first; this ends a wait on a server that is silent.
      query_timeout: run.timeoutMs + 1000,
    })
    client.on('error', () => {})
    await client.connect()
    await client.query(run.access === 'read' ? 'begin transaction read only' : 'begin')
    // The extended protocol takes one statement, so a query cannot end the
    // read-only transaction and write after it.
    const query = {
      text: run.text,
      values: [...run.values],
      queryMode: 'extended',
      rowMode: 'array' as const,
    }
    const result = await client.query(query)
    await client.query(run.access === 'read' ? 'rollback' : 'commit')
    run.answer?.(rowsAsJson(result.rows))
    return undefined
  } catch (error) {
    if (error instanceof pg.DatabaseError) {
      return error.code === '57014' ? 'timeout' : `sql error ${error.code}`
    }
    return error instanceof Error && /timeout/i.test(error.message) ? 'timeout' : 'unreachable'
  } finally {
    await client?.end().catch(() => {})
  }
}

async function runSqlServer(run: SqlRun): Promise<string | undefined> {
  let connection: Connection | undefined
  try {
    const open = sqlServer(run)
    connection = open
    await step((done) => open.connect(done))
    await step((done) => open.beginTransaction(done))
    const rows: unknown[] = []
    await step((done) => {
      const request = new Request(run.text, (error) => done(error ?? undefined))
      run.values.forEach((value, index) => {
        bind(request, `p${index + 1}`, value)
      })
      if (run.answer !== undefined) {
        request.on('row', (columns: readonly { readonly value: unknown }[]) => {
          if (rows.length < MAX_ROWS) rows.push(columns.map((column) => column.value))
        })
      }
      open.execSql(request)
    })
    await step((done) =>
      run.access === 'read' ? open.rollbackTransaction(done) : open.commitTransaction(done)
    )
    run.answer?.(rowsAsJson(rows))
    return undefined
  } catch (error) {
    const { code, number } = error as { code?: unknown; number?: unknown }
    if (code === 'ETIMEOUT') return 'timeout'
    return typeof number === 'number' ? `sql error ${number}` : 'unreachable'
  } finally {
    // Closing with an open transaction rolls it back.
    connection?.close()
  }
}

/** A connection from `sqlserver://user:password@host:1433/database`. */
function sqlServer(run: SqlRun): Connection {
  const url = new URL(run.url)
  const connection = new Connection({
    server: url.hostname,
    authentication: {
      type: 'default',
      options: {
        userName: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
      },
    },
    options: {
      database: decodeURIComponent(url.pathname.slice(1)),
      port: url.port === '' ? 1433 : Number(url.port),
      encrypt: url.searchParams.get('encrypt') !== 'false',
      trustServerCertificate: url.searchParams.get('trustServerCertificate') === 'true',
      connectTimeout: run.timeoutMs,
      requestTimeout: run.timeoutMs,
    },
  })
  connection.on('error', () => {})
  return connection
}

function step(start: (done: (error?: Error | null) => void) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    start((error) => (error ? reject(error) : resolve()))
  })
}

function bind(request: Request, name: string, value: unknown): void {
  if (typeof value === 'boolean') request.addParameter(name, TYPES.Bit, value)
  else if (typeof value === 'number' && Number.isSafeInteger(value)) {
    request.addParameter(name, TYPES.BigInt, value)
  } else if (typeof value === 'number') request.addParameter(name, TYPES.Float, value)
  else {
    const text = value === null || typeof value === 'string' ? value : JSON.stringify(value)
    request.addParameter(name, TYPES.NVarChar, text)
  }
}
