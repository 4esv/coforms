import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { databaseUrlForRun, freePort, queryDatabase, testDatabaseUrl } from './config.js'
import { startCoforms } from './server.js'

// DE-4, ID-7: the demo organization behind the real binary, for the suites that
// need people, forms and a history and no identity provider. Each suite has a
// database of its own and drops it.

const REPO = join(import.meta.dirname, '..')

/** One person who is signed in. */
export type Visitor = {
  readonly id: string
  readonly token: string
  readonly call: <T>(
    method: string,
    path: string,
    body?: unknown
  ) => Promise<{ readonly status: number; readonly body: T }>
  /** Read a path that must answer 200. */
  readonly get: <T>(path: string) => Promise<T>
  /** Append one operation. */
  readonly act: (
    type: string,
    payload: object
  ) => Promise<{ status: number; body: { seq: number } }>
}

export type Museum = {
  readonly origin: string
  readonly databaseUrl: string
  readonly sql: (query: string) => string[]
  readonly cli: (args: readonly string[]) => {
    readonly status: number | null
    readonly stdout: string
    readonly stderr: string
  }
  readonly as: (name: string) => Promise<Visitor>
  readonly stop: () => Promise<void>
}

/** Start the demo organization: init, seed and serve, with nothing but PostgreSQL. */
export async function openMuseum(name: string): Promise<Museum> {
  const databaseUrl = databaseUrlForRun(testDatabaseUrl(), name)
  const database = new URL(databaseUrl).pathname.slice(1)
  const drop = () =>
    queryDatabase(testDatabaseUrl(), `drop database if exists "${database}" with (force)`)
  drop()
  const directory = mkdtempSync(join(tmpdir(), 'coforms-museum-'))
  const origin = `http://127.0.0.1:${await freePort()}`
  const flags = [
    ...['--config', join(directory, 'coforms.toml'), '--public-url', origin],
    ...['--database-url', databaseUrl, '--identity-provider', 'demo'],
    ...['--keycloak-url', 'http://127.0.0.1:1'],
  ]
  const cli: Museum['cli'] = (args) => {
    const result = spawnSync(
      process.execPath,
      ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), ...args, ...flags],
      { cwd: REPO, encoding: 'utf8' }
    )
    return { status: result.status, stdout: result.stdout, stderr: result.stderr }
  }
  for (const args of [
    ['init', '--no-serve', '--admin-email', 'admin@demo.local'],
    ['seed', 'demo', '--profile', 'organization'],
  ]) {
    const result = cli(args)
    if (result.status !== 0) throw new Error(`${args.join(' ')}: ${result.stderr}${result.stdout}`)
  }
  const service = await startCoforms(['serve', ...flags], origin)
  return {
    origin,
    databaseUrl,
    sql: (query) => queryDatabase(databaseUrl, query),
    cli,
    as: (person) => signIn(origin, person),
    stop: async () => {
      await service.stop()
      rmSync(directory, { recursive: true, force: true })
      drop()
    },
  }
}

export async function signIn(origin: string, person: string): Promise<Visitor> {
  const answer = await fetch(`${origin}/api/v1/auth/demo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ principal: person }),
  })
  if (!answer.ok) throw new Error(`${person}: ${answer.status} ${await answer.text()}`)
  const token = answer.headers.getSetCookie()[0]?.split(/[=;]/)[1] ?? ''
  const call: Visitor['call'] = async (method, path, body) => {
    const response = await fetch(`${origin}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await response.text()
    const json = response.headers.get('content-type')?.includes('json') === true
    return { status: response.status, body: json ? JSON.parse(text) : text }
  }
  const get: Visitor['get'] = async (path) => {
    const { status, body } = await call<never>('GET', path)
    if (status !== 200) throw new Error(`${person} ${path}: ${status} ${JSON.stringify(body)}`)
    return body
  }
  const { principal } = await get<{ principal: { id: string } }>('/session')
  return {
    id: principal.id,
    token,
    call,
    get,
    act: (type, payload) =>
      call('POST', '/operations', {
        id: randomUUID(),
        type,
        at: Date.now(),
        actor: principal.id,
        payload,
      }),
  }
}
