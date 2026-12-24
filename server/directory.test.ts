import type { Pool } from 'pg'
import { afterEach, expect, test, vi } from 'vitest'
import { type Config, defaultConfig, loadConfig } from './config.js'
import {
  checkIdentityProvider,
  createDirectoryUser,
  listDirectoryUsers,
  releaseDirectoryPool,
  useDirectoryPool,
} from './directory.js'

// Issue #291, ID-7, ADR 0016: one configuration value decides who answers for
// people and groups, and nothing else in the server knows.

const demo: Config = { ...defaultConfig, identity: { provider: 'demo', demoKey: '' } }

/** A pool that records its queries and answers rows. */
function recordingPool(rows: readonly unknown[] = []) {
  const queries: string[] = []
  const pool = {
    query: async (text: string) => {
      queries.push(text)
      return { rows, rowCount: rows.length }
    },
  } as unknown as Pool
  return { pool, queries }
}

afterEach(() => vi.unstubAllGlobals())

test('#291 the demo provider reads PostgreSQL and calls no identity provider', async () => {
  const fetchSpy = vi.fn()
  vi.stubGlobal('fetch', fetchSpy)
  const { pool, queries } = recordingPool([
    {
      id: 'p-1',
      email: 'ana@demo.local',
      display_name: 'Ana Ruiz',
      title: 'Registrar',
      manager_id: null,
      disabled: false,
    },
  ])
  useDirectoryPool(demo, pool)
  try {
    expect(await listDirectoryUsers(demo)).toEqual([
      {
        id: 'p-1',
        email: 'ana@demo.local',
        displayName: 'Ana Ruiz',
        title: 'Registrar',
        status: 'active',
        groups: [],
      },
    ])
    expect(await checkIdentityProvider(demo)).toContain('demo directory')
    const created = await createDirectoryUser(demo, { email: 'b@demo.local', displayName: 'B' })
    expect(created.temporaryPassword).toBe('')
  } finally {
    releaseDirectoryPool(demo, pool)
  }
  expect(queries.length).toBeGreaterThan(0)
  expect(fetchSpy).not.toHaveBeenCalled()
})

test('#291 the default provider is Keycloak and leaves the demo tables alone', async () => {
  vi.stubGlobal('fetch', async () => {
    throw new Error('keycloak was called')
  })
  const { pool, queries } = recordingPool()
  useDirectoryPool(defaultConfig, pool)
  try {
    await expect(listDirectoryUsers(defaultConfig)).rejects.toThrow('keycloak was called')
  } finally {
    releaseDirectoryPool(defaultConfig, pool)
  }
  expect(queries).toEqual([])
})

test('#291 the provider and the key come from the environment or a flag', () => {
  const absent = new Map([['--config', ['/nonexistent.toml']]])
  expect(loadConfig(absent, {}).identity).toEqual({ provider: 'keycloak', demoKey: '' })
  expect(
    loadConfig(absent, { COFORMS_IDENTITY_PROVIDER: 'demo', COFORMS_DEMO_KEY: 'k' }).identity
  ).toEqual({ provider: 'demo', demoKey: 'k' })
  const flags = new Map([...absent, ['--identity-provider', ['demo']] as const])
  expect(loadConfig(new Map(flags), {}).identity.provider).toBe('demo')
  expect(() => loadConfig(absent, { COFORMS_IDENTITY_PROVIDER: 'ldap' })).toThrow(
    /identity.provider.*keycloak, demo/
  )
})
