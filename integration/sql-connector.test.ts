import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { parseConnector } from '../engine/connector.js'
import { callConnector } from '../server/connectors.js'
import { testConfig } from './config.js'

// Issue #85, SE-7, I3: the SQL executor against a real PostgreSQL. A value is
// bound and never runs, a read cannot write whatever its query says, a slow
// query times out and a repeated write is told apart by its idempotency key.

const table = `sql_${randomUUID().slice(0, 8)}`
const client = new pg.Client({ connectionString: testConfig().databaseUrl })
const secrets = { records: { url: testConfig().databaseUrl } }

const queries: Record<string, { access: 'read' | 'write'; query: string; timeoutMs?: number }> = {
  find: { access: 'read', query: `select name from ${table} where name = :name` },
  write: { access: 'read', query: `insert into ${table} values ('read', :name)` },
  escape: { access: 'read', query: `commit; insert into ${table} values ('escape', :name)` },
  unlock: {
    access: 'read',
    query: `select set_config('transaction_read_only', 'off', true), :name::text`,
  },
  add: {
    access: 'write',
    query: `insert into ${table} values (:idempotency_key, :name) on conflict (key) do nothing`,
  },
  slow: { access: 'write', query: 'select pg_sleep(5)', timeoutMs: 200 },
}

const connectors = new Map([
  [
    'records',
    parseConnector('records', {
      kind: 'sql',
      dialect: 'postgres',
      secret: 'records',
      operations: Object.entries(queries).map(([name, query]) => ({ name, ...query })),
    }),
  ],
])

function call(operation: string, name: string, key = 'key-1') {
  return callConnector(connectors, secrets, {
    name: `connector:records.${operation}`,
    params: { name },
    idempotencyKey: key,
  })
}

async function rows() {
  return (await client.query(`select key, name from ${table} order by key`)).rows
}

beforeAll(async () => {
  await client.connect()
  await client.query(`create table ${table} (key text primary key, name text not null)`)
})

afterAll(async () => {
  await client.query(`drop table if exists ${table}`)
  await client.end()
})

test('#85 SE-7 a value is bound, so SQL in it is only text', async () => {
  const hostile = `'; drop table ${table}; --`
  expect(await call('add', hostile)).toBe('sent')
  expect(await call('find', hostile)).toBe('sent')
  expect(await rows()).toEqual([{ key: 'key-1', name: hostile }])
})

test('#85 SE-7 a read connection cannot write', async () => {
  const before = await rows()
  expect(await call('write', 'x')).toBe('sql error 25006')
  // One statement only: a query cannot end the transaction and go on.
  expect(await call('escape', 'x')).toBe('sql error 42601')
  expect(await call('unlock', 'x')).toBe('sql error 25001')
  expect(await rows()).toEqual(before)
})

test('#85 SE-7 I3 a repeated write with one key writes once', async () => {
  expect(await call('add', 'first', 'key-2')).toBe('sent')
  expect(await call('add', 'again', 'key-2')).toBe('sent')
  expect((await rows()).filter((row) => row.key === 'key-2')).toEqual([
    { key: 'key-2', name: 'first' },
  ])
})

test('#85 SE-7 a slow query times out and a wrong password is only a code', async () => {
  expect(await call('slow', 'x')).toBe('timeout')
  const wrong = new URL(testConfig().databaseUrl)
  wrong.password = 'wrong-password'
  expect(
    await callConnector(
      connectors,
      { records: { url: wrong.href } },
      { name: 'connector:records.find', params: { name: 'x' }, idempotencyKey: 'k' }
    )
  ).toBe('sql error 28P01')
})
