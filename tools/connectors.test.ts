import { expect, test } from 'vitest'
import { connectorsOf } from '../engine/connector.js'
import { resolveClientOperation } from '../server/intents.js'

// Issue #84, SE-6, I3, I7, D4: administrators configure connectors. A person
// with `org.connectors` configures a connector and declares each operation
// `read` or `write`; an operation that declares neither is `write`.

const admin = [{ principal: 'user:ada', scopes: ['org.connectors'], resource: 'org' }]

function configure(grants: typeof admin, definition: unknown) {
  return resolveClientOperation(
    {
      log: [],
      principal: { id: 'user:ada', groups: [] },
      grants,
      resolver: () => () => [],
      now: () => 1,
    },
    {
      id: 'configure-1',
      at: 1,
      type: 'config.connector.changed@1',
      payload: { connector: 'registrar', change: 'configured', definition },
    }
  )
}

const definition = {
  kind: 'http',
  url: 'https://sis.example.edu/api',
  operations: [
    { name: 'student', access: 'read', method: 'GET', path: '/student' },
    { name: 'enroll', method: 'POST', path: '/enroll' },
  ],
}

test('#84 SE-6 an operation that declares no access is write', () => {
  const result = configure(admin, definition)
  expect(result).toMatchObject({
    operation: {
      type: 'config.connector.changed@1',
      actor: 'user:ada',
      payload: {
        definition: {
          operations: [{ access: 'read' }, { access: 'write', timeoutMs: 10_000 }],
        },
      },
    },
  })
})

test('#84 SE-6 a user without org.connectors gets 403', () => {
  expect(configure([], definition)).toMatchObject({ status: 403 })
})

test('#84 SE-6 a definition holds no secret value and no unknown key', () => {
  for (const unsafe of [
    { ...definition, password: 'hunter2' },
    { ...definition, url: 'https://admin:hunter2@sis.example.edu' },
    { ...definition, url: 'https://sis.example.edu/api?key=hunter2' },
    { ...definition, secret: 'Bearer hunter2' },
  ]) {
    const result = configure(admin, unsafe)
    expect(result).toMatchObject({ status: 400 })
    expect(JSON.stringify(result)).not.toContain('hunter2')
  }
})

test('#84 SE-6 I4 the log answers the last configuration of each connector', () => {
  const configured = configure(admin, definition)
  if (!('operation' in configured)) throw new Error(configured.error)
  const { operation } = configured
  const event = { ...operation, seq: 1, operationId: operation.id }
  expect(
    connectorsOf([event])
      .get('registrar')
      ?.operations.map((o) => o.access)
  ).toEqual(['read', 'write'])
  const removed = { ...event, seq: 2, payload: { connector: 'registrar', change: 'removed' } }
  expect(connectorsOf([event, removed]).size).toBe(0)
})
