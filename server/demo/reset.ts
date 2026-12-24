// ID-7, DE-4, DE-5: start a demo again from nothing, or from a backup, while it
// runs. The new store is built in a schema of its own beside the running one,
// so a visitor waits only for the exchange of the tables, which takes
// milliseconds. A build that fails changes nothing.

import type { Pool } from 'pg'
import { loadSandbox } from '../../engine/sandbox.js'
import { appendAdministratorGrants } from '../bootstrap.js'
import type { Config } from '../config.js'
import {
  createPool,
  importStore,
  readHead,
  replaceStore,
  runMigrations,
  type StoreBackup,
} from '../db.js'
import {
  claimStore,
  ensureAdministrator,
  isDemo,
  listDirectoryUsers,
  releaseDirectoryPool,
  useDirectoryPool,
} from '../directory.js'
import { syncDirectory } from '../sync.js'
import { seedOrganization } from './organization.js'
import { FIRST_PERSON } from './people.js'

/** Where the next store is built. */
const NEXT = 'demo_next'

/** One reset at a time, for every process on the database. */
const RESET_LOCK = 0x0c0f0de0

/** The address of a demo administrator that no one chose. */
export const DEMO_ADMIN = 'admin@example.com'

/** Start the demo organization again. The administrator keeps the address. */
export async function resetDemo(config: Config, pool: Pool): Promise<{ events: number }> {
  // The history of the demo runs the rules of its flows (#296).
  await loadSandbox()
  return replaceDemo(config, pool, async (next, nextPool) => {
    const people = await listDirectoryUsers(config)
    // The seed gives the first account the name and the title of a person.
    const titles: readonly string[] = ['Administrator', FIRST_PERSON.title]
    const admin = people.find((person) => titles.includes(person.title ?? ''))
    const email = admin?.email ?? DEMO_ADMIN
    const id = await ensureAdministrator(next, { email, password: '' })
    await appendAdministratorGrants(nextPool, id)
    await seedOrganization(next, nextPool)
  })
}

/** Put a backup of a demo in the place of what the demo holds now. */
export async function restoreDemo(
  config: Config,
  pool: Pool,
  backup: StoreBackup
): Promise<{ events: number }> {
  if (backup.demoDirectory === undefined) {
    throw new Error('the backup holds no demo people; it comes from another kind of installation')
  }
  return replaceDemo(config, pool, async (_next, nextPool) => {
    await importStore(nextPool, backup)
  })
}

async function replaceDemo(
  config: Config,
  pool: Pool,
  build: (next: Config, nextPool: Pool) => Promise<void>
): Promise<{ events: number }> {
  if (!isDemo(config)) throw new Error('only a demo starts again; this server uses Keycloak')
  await claimStore(pool, config)
  const url = new URL(config.databaseUrl)
  url.searchParams.set('options', `-c search_path=${NEXT}`)
  const next: Config = { ...config, databaseUrl: url.toString() }
  const turn = await pool.connect()
  try {
    const lock = await turn.query<{ mine: boolean }>('select pg_try_advisory_lock($1) as mine', [
      RESET_LOCK,
    ])
    if (lock.rows[0]?.mine !== true) throw new Error('another reset of this demo is running')
    try {
      // A build that stopped half way leaves its schema.
      await turn.query(`drop schema if exists ${NEXT} cascade`)
      await turn.query(`create schema ${NEXT}`)
      const head = await readHead(pool)
      const nextPool = createPool(next.databaseUrl)
      try {
        await runMigrations(nextPool)
        await claimStore(nextPool, next)
        // Positions on the new log are higher, so nothing that a page or a
        // follower remembers of the old one names an event of the new one.
        await nextPool.query(`alter table events alter column seq restart with ${head + 1000}`)
        useDirectoryPool(next, nextPool)
        await build(next, nextPool)
        await syncDirectory(nextPool, next, Date.now())
        const count = await nextPool.query<{ events: string }>(
          'select count(*) as events from events'
        )
        await replaceStore(pool, NEXT)
        return { events: Number(count.rows[0]?.events ?? 0) }
      } finally {
        releaseDirectoryPool(next, nextPool)
        await nextPool.end()
      }
    } finally {
      await turn.query('select pg_advisory_unlock($1)', [RESET_LOCK])
    }
  } finally {
    turn.release()
  }
}
