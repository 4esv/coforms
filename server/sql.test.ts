import { beforeEach, expect, test, vi } from 'vitest'
import { parseConnector } from '../engine/connector.js'
import { callConnector } from './connectors.js'

// Issue #85, SE-7: the SQL Server executor against a stand-in driver. It
// records what the executor asks of the driver.

const driver = vi.hoisted(() => ({
  log: [] as unknown[],
  failure: undefined as { code?: string; number?: number; message: string } | undefined,
}))

vi.mock('tedious', () => {
  class Request {
    readonly parameters: unknown[] = []
    constructor(
      readonly text: string,
      readonly done: (error?: unknown) => void
    ) {}
    addParameter(name: string, type: { name: string }, value: unknown): void {
      this.parameters.push([name, type.name, value])
    }
  }
  class Connection {
    constructor(config: { options: Record<string, unknown> }) {
      driver.log.push(['open', config.options.requestTimeout, config.options.encrypt])
    }
    on(): void {}
    connect(done: () => void): void {
      done()
    }
    beginTransaction(done: () => void): void {
      driver.log.push('begin')
      done()
    }
    execSql(request: Request): void {
      driver.log.push([request.text, request.parameters])
      request.done(driver.failure)
    }
    commitTransaction(done: () => void): void {
      driver.log.push('commit')
      done()
    }
    rollbackTransaction(done: () => void): void {
      driver.log.push('rollback')
      done()
    }
    close(): void {
      driver.log.push('close')
    }
  }
  const TYPES = Object.fromEntries(
    ['Bit', 'BigInt', 'Float', 'NVarChar'].map((name) => [name, { name }])
  )
  return { Connection, Request, TYPES }
})

const connectors = new Map([
  [
    'sis',
    parseConnector('sis', {
      kind: 'sql',
      dialect: 'sqlserver',
      secret: 'sis',
      operations: [
        { name: 'find', access: 'read', query: 'select * from s where id = :id', timeoutMs: 250 },
        { name: 'add', query: 'insert into s values (:id, :idempotency_key)' },
      ],
    }),
  ],
])
const secrets = { sis: { url: 'sqlserver://app:p%40ss@db.test/records' } }

function call(operation: string, params: Record<string, unknown>) {
  return callConnector(connectors, secrets, {
    name: `connector:sis.${operation}`,
    params,
    idempotencyKey: 'key-1',
  })
}

beforeEach(() => {
  driver.log.length = 0
  driver.failure = undefined
})

test('#85 SE-7 values are bound, a read rolls back and a write commits', async () => {
  const hostile = "1'; drop table s --"
  expect(await call('find', { id: hostile })).toBe('sent')
  expect(await call('add', { id: 7, idempotency_key: 'from the flow' })).toBe('sent')

  expect(driver.log).toEqual([
    ['open', 250, true],
    'begin',
    ['select * from s where id = @p1', [['p1', 'NVarChar', hostile]]],
    'rollback',
    'close',
    ['open', 10_000, true],
    'begin',
    [
      'insert into s values (@p1, @p2)',
      [
        ['p1', 'BigInt', 7],
        ['p2', 'NVarChar', 'key-1'],
      ],
    ],
    'commit',
    'close',
  ])
})

test('#85 SE-7 a failure is a short outcome that holds no driver message', async () => {
  driver.failure = { code: 'ETIMEOUT', message: 'p@ss timed out' }
  expect(await call('find', { id: 1 })).toBe('timeout')
  driver.failure = { number: 208, message: 'p@ss: invalid object' }
  expect(await call('find', { id: 1 })).toBe('sql error 208')
  expect(await call('find', {})).toBe('a parameter is missing')
  expect(
    await callConnector(
      connectors,
      { sis: { authorization: 'Bearer x', origin: 'https://db.test' } },
      { name: 'connector:sis.find', params: { id: 1 }, idempotencyKey: 'k' }
    )
  ).toBe('the secret is not for this destination')
})
