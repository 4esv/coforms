import { expect, test } from 'vitest'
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

test.fails('#84 SE-6 an operation that declares no access is write', () => {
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

test.fails('#84 SE-6 a user without org.connectors gets 403', () => {
  expect(configure([], definition)).toMatchObject({ status: 403 })
})
