import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createPool, fireDueTimers } from '../server/db.js'
import type { SeedOrganizationResult } from '../server/demo/organization.js'
import { json, passwordToken } from './auth.js'
import {
  databaseUrlForRun,
  freePort,
  queryDatabase,
  type TestConfig,
  testConfig,
} from './config.js'
import { type CoformsProcess, startCoforms } from './server.js'

// Issue #295, DE-4, AC-1, FM-7, SE-1, SE-3, I3, I4: the demo organization
// against the real Compose stack. `coforms seed demo --profile organization`
// loads the university; its people sign in, see the flows that a group grant gives
// them and read the work that waits for them. Nothing of the past is due for
// the worker, a rebuild gives the same state, and a clear removes all of it.

const REPO = join(import.meta.dirname, '..')

type Setup = {
  readonly config: TestConfig
  readonly dir: string
  readonly configPath: string
  readonly databaseUrl: string
  readonly publicUrl: string
  readonly service: CoformsProcess
}

let setup: Setup | undefined

beforeAll(async () => {
  const config = testConfig()
  const dir = mkdtempSync(join(tmpdir(), 'coforms-organization-'))
  const databaseUrl = databaseUrlForRun(config.databaseUrl)
  const publicUrl = `http://127.0.0.1:${await freePort()}`
  const configPath = join(dir, 'coforms.toml')
  const service = await startCoforms(
    [
      'init',
      '--config',
      configPath,
      '--database-url',
      databaseUrl,
      '--public-url',
      publicUrl,
      '--admin-email',
      `organization-admin-${randomUUID().slice(0, 8)}@test.local`,
      '--admin-password',
      'organization-admin-password',
      '--keycloak-url',
      config.keycloakUrl,
      '--keycloak-realm',
      config.realm,
      '--keycloak-admin-user',
      config.keycloakAdmin,
      '--keycloak-admin-password',
      config.keycloakAdminPassword,
      '--no-open',
    ],
    publicUrl
  )
  setup = { config, dir, configPath, databaseUrl, publicUrl, service }
}, 120_000)

afterAll(async () => {
  if (setup === undefined) return
  runCli('seed', 'clear', '--yes')
  await setup.service.stop()
  rmSync(setup.dir, { recursive: true, force: true })
})

function requireSetup(): Setup {
  if (setup === undefined) throw new Error('integration: the setup did not run')
  return setup
}

/** Run one CLI command against the setup and read its JSON answer. */
function runCli<T>(...args: readonly string[]): T {
  const result = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      join(REPO, 'cli', 'main.ts'),
      ...args,
      '--config',
      requireSetup().configPath,
      '--json',
    ],
    { cwd: REPO, encoding: 'utf8' }
  )
  if (result.status !== 0) throw new Error(`${args.join(' ')} failed: ${result.stdout}`)
  return JSON.parse(result.stdout) as T
}

/** The rows that a rebuild must reproduce. */
function state(): readonly string[] {
  const { databaseUrl } = requireSetup()
  return [
    "select id || coalesce(current_step, '') || status || version || values::text from instances order by id",
    "select id || state || coalesce(holder, '') || assignees::text from tasks order by id",
    'select id || fire_at || coalesce(fired_at, 0) from timers order by id',
    'select id || status from outbox order by id',
  ].flatMap((query) => queryDatabase(databaseUrl, query))
}

test('#295 DE-4 the organization loads, its people work in it, and it goes away again', async () => {
  const { config, databaseUrl, publicUrl } = requireSetup()
  const seed = runCli<SeedOrganizationResult>('seed', 'demo', '--profile', 'organization')
  expect(seed.alreadySeeded).toBe(false)
  expect(seed.users).toHaveLength(48)
  expect(seed.flows).toHaveLength(10)
  const instances = seed.instances ?? []
  expect(instances.length).toBeGreaterThanOrEqual(370)
  expect(
    runCli<SeedOrganizationResult>('seed', 'demo', '--profile', 'organization').alreadySeeded
  ).toBe(true)

  const read = async <T>(displayName: string, path: string): Promise<T> => {
    const user = seed.users?.find((entry) => entry.displayName === displayName)
    if (user === undefined) throw new Error(`the organization has no ${displayName}`)
    const token = await passwordToken(config, user.email, user.password)
    const headers = { authorization: `Bearer ${token}` }
    return json<T>(await fetch(`${publicUrl}${path}`, { headers }), `${displayName} ${path}`)
  }

  // The grant that lets everyone start a flow is on a directory group (AC-1).
  const flows = await read<readonly { slug: string }[]>('Hannah Brooks', '/api/v1/flows')
  expect(flows.map((flow) => flow.slug).sort()).toEqual(seed.flows?.map((flow) => flow.slug).sort())

  // The committee step needs everyone (AS-7), so nobody claims it: it waits in
  // My tasks of each member who has not decided yet (VT-1).
  const waiting = instances.find((instance) => instance.step === 'review_committee')
  const mine = await read<readonly { instanceId: string }[]>(
    'Michael Tanaka',
    '/api/v1/inbox?tab=my'
  )
  expect(mine.map((item) => item.instanceId)).toContain(waiting?.id)
  const available = await read<readonly { instanceId: string }[]>(
    'Michael Tanaka',
    '/api/v1/inbox?tab=available'
  )
  expect(available.map((item) => item.instanceId)).not.toContain(waiting?.id)
  const proposal = await read<{ values: Record<string, unknown> }>(
    'Michael Tanaka',
    `/api/v1/instances/${waiting?.id}`
  )
  expect(proposal.values.legal_summary, 'what legal affairs wrote (FM-7)').toEqual(
    expect.any(String)
  )

  // Nothing old is left for a worker: no message to send, no timer to fire.
  expect(queryDatabase(databaseUrl, 'select distinct status from outbox')).toEqual(['suppressed'])
  const pool = createPool(databaseUrl)
  try {
    expect(await fireDueTimers(pool, Date.now())).toBe(0)
  } finally {
    await pool.end()
  }

  const before = state()
  runCli('admin', 'rebuild')
  expect(state()).toEqual(before)

  const cleared = runCli<{ cleared: Record<string, readonly unknown[]> }>('seed', 'clear', '--yes')
  expect(cleared.cleared.instances).toHaveLength(instances.length)
  expect(cleared.cleared.users).toHaveLength(48)
  expect(queryDatabase(databaseUrl, 'select count(*) from instances')).toEqual(['0'])
}, 240_000)
