import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { databaseUrlForRun, freePort, queryDatabase, testDatabaseUrl } from './config.js'
import { startCoforms } from './server.js'

// DE-4, ID-7: a real server with the seeded university and no identity
// provider, for the suites that read what many people would see.

const REPO = join(import.meta.dirname, '..')

/** One signed-in person: their reads, their changes and their intents. */
export type DemoPerson = {
  readonly id: string
  /** The session cookie, for a request that leaves something else out. */
  readonly cookie: string
  readonly get: <T = Record<string, unknown>>(path: string, status?: number) => Promise<T>
  readonly send: (
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown
  ) => Promise<Response>
  readonly post: (type: string, payload: Record<string, unknown>) => Promise<Response>
  /** Any read, whatever it answers. */
  readonly read: (path: string) => Promise<Response>
  /** The raw bytes of a file, as the interface sends them (ADR 0031). */
  readonly upload: (path: string, content: string | Uint8Array) => Promise<Response>
}

export type Demo = {
  readonly origin: string
  readonly databaseUrl: string
  readonly person: (name: string) => Promise<DemoPerson>
  readonly stop: () => Promise<void>
}

/** Start a server on a database of its own, with every request of the demo in it. */
export async function startDemo(name: string, extra: readonly string[] = []): Promise<Demo> {
  const databaseUrl = databaseUrlForRun(testDatabaseUrl(), name)
  const drop = (): void => {
    const database = new URL(databaseUrl).pathname.slice(1)
    queryDatabase(testDatabaseUrl(), `drop database if exists "${database}" with (force)`)
  }
  const directory = mkdtempSync(join(tmpdir(), `coforms-${name}-`))
  const origin = `http://127.0.0.1:${await freePort()}`
  const flags = [
    ...['--config', join(directory, 'coforms.toml'), '--public-url', origin],
    ...['--database-url', databaseUrl, '--identity-provider', 'demo', ...extra],
  ]
  const run = (args: readonly string[]): void => {
    const done = spawnSync(
      process.execPath,
      ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), ...args, ...flags],
      { cwd: REPO, encoding: 'utf8' }
    )
    if (done.status !== 0) throw new Error(`coforms ${args.join(' ')}: ${done.stderr}`)
  }
  drop()
  run(['init', '--no-serve', '--admin-email', 'admin@demo.local'])
  run(['seed', 'demo', '--profile', 'organization'])
  const service = await startCoforms(['serve', ...flags], origin)
  return {
    origin,
    databaseUrl,
    person: (who) => signIn(origin, who),
    stop: async () => {
      await service.stop()
      rmSync(directory, { recursive: true, force: true })
      drop()
    },
  }
}

async function signIn(origin: string, name: string): Promise<DemoPerson> {
  const chosen = await fetch(`${origin}/api/v1/auth/demo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ principal: name }),
  })
  if (!chosen.ok) throw new Error(`${name}: ${chosen.status}`)
  const cookie = chosen.headers
    .getSetCookie()
    .map((entry) => entry.split(';')[0])
    .join('; ')
  const session = (await chosen.json()) as {
    readonly principal: { readonly id: string }
    readonly csrfToken: string
  }
  const send: DemoPerson['send'] = (method, path, body) =>
    fetch(`${origin}/api/v1${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': session.csrfToken,
        origin,
        cookie,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  return {
    id: session.principal.id,
    cookie,
    get: async <T>(path: string, status = 200): Promise<T> => {
      const answer = await fetch(`${origin}/api/v1${path}`, { headers: { cookie } })
      if (answer.status !== status) {
        throw new Error(`${name} ${path}: ${answer.status} ${await answer.text()}`)
      }
      return (await answer.json()) as T
    },
    send,
    post: (type, payload) =>
      send('POST', '/operations', { id: randomUUID(), type, at: Date.now(), payload }),
    read: (path) => fetch(`${origin}/api/v1${path}`, { headers: { cookie } }),
    upload: (path, content) =>
      fetch(`${origin}/api/v1${path}`, {
        method: 'POST',
        headers: { 'x-csrf-token': session.csrfToken, origin, cookie },
        body: Buffer.from(content),
      }),
  }
}
