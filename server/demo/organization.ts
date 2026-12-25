// Issue #295, DE-4, ID-6, ID-7: load the demo organization. The directory gives
// the people their ids, the replay (replay.ts) makes the operations, and one
// transaction appends them with their `seed_records`, so `seed clear` removes
// them as it removes the story seed.
//
// The history is in the past, so its messages are recorded `suppressed` and its
// due timers are already fired: a worker that starts afterwards sends nothing
// old. Timers that are not due yet stay armed, and those are real.

import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import type { Config } from '../config.js'
import { appendSeedRun, type NewSeedRecord, readSeedRecords } from '../db.js'
import {
  addGroupMember,
  createDirectoryGroup,
  createDirectoryUser,
  deleteDirectoryGroup,
  deleteDirectoryUser,
  isDemo,
  listDirectoryGroups,
  listDirectoryUsers,
} from '../directory.js'
import { insertFile, postgresFiles } from '../files.js'
import { DEMO_PROFILE, grantRecordId } from '../seed.js'
import { FLOWS } from './flows/index.js'
import type { PersonNews } from './news.js'
import {
  addressOf,
  FIRST_PERSON,
  GROUPS,
  ORGANIZATION,
  PEOPLE,
  type PersonKey,
  TEAMS,
} from './people.js'
import { type ReplayedInstance, type ReplayInput, replayHistory } from './replay.js'

/** One person of the organization, with the password that is shown once. */
export type OrganizationUser = {
  readonly id: string
  readonly displayName: string
  readonly title: string
  readonly email: string
  /** Empty with the demo directory, which has no passwords (ID-7). */
  readonly password: string
}

/** What `seed demo --profile organization` answers. */
export type SeedOrganizationResult = {
  readonly profile: typeof DEMO_PROFILE
  readonly alreadySeeded: boolean
  readonly organization?: string
  readonly run?: string
  readonly users?: readonly OrganizationUser[]
  readonly teams?: readonly { readonly name: string; readonly members: readonly string[] }[]
  readonly groups?: readonly {
    readonly id: string
    readonly name: string
    readonly members: readonly string[]
  }[]
  readonly flows?: readonly {
    readonly slug: string
    readonly title: string
    readonly url: string
  }[]
  readonly instances?: readonly ReplayedInstance[]
  readonly records?: number
}

/** The two sources of a run (I6): a fixed pair gives the same history for the same people. */
export type SeedOrganizationOptions = { readonly seed?: string; readonly now?: number }

/** Load the demo organization, or report that a demo is already there (DE-4). */
export async function seedOrganization(
  config: Config,
  pool: Pool,
  options: SeedOrganizationOptions = {}
): Promise<SeedOrganizationResult> {
  const known = await readSeedRecords(pool, DEMO_PROFILE)
  const live = known.filter((record) => record.clearedAt === null)
  if (live.length > 0) {
    return { profile: DEMO_PROFILE, alreadySeeded: true, records: live.length }
  }
  const run = options.seed ?? randomUUID().slice(0, 8)
  const now = options.now ?? Date.now()
  const suffix = await storeSuffix(
    pool,
    known.map((record) => record.id)
  )
  const inDirectory = await directorySuffix(config)
  // The script is checked before the directory gets anyone: a refused act must
  // not leave people behind.
  replayHistory({ ...rehearsal(), suffix, seed: run, now })

  const users = {} as Record<PersonKey, string>
  const addresses = {} as Record<PersonKey, string>
  const groups = {} as Record<keyof typeof GROUPS, string>
  try {
    const people: OrganizationUser[] = []
    for (const person of PEOPLE) {
      const email = addressOf(person, inDirectory)
      const created = await createDirectoryUser(config, {
        email,
        displayName: person.displayName,
        title: person.title,
        ...(person.manager === undefined ? {} : { managerId: users[person.manager] }),
      })
      users[person.key] = created.id
      addresses[person.key] = email
      const { displayName, title } = person
      people.push({
        id: created.id,
        displayName,
        title,
        email,
        password: created.temporaryPassword,
      })
    }
    const made: { id: string; name: string; members: readonly string[] }[] = []
    for (const key of Object.keys(GROUPS) as (keyof typeof GROUPS)[]) {
      const group = await createDirectoryGroup(config, `${GROUPS[key].name}${inDirectory}`)
      groups[key] = group.id
      const members = GROUPS[key].members.map((member) => users[member])
      for (const member of members) await addGroupMember(config, group.id, member)
      made.push({ ...group, members })
    }

    const history = replayHistory({ users, addresses, groups, suffix, seed: run, now })
    const record = (kind: NewSeedRecord['kind'], id: string): NewSeedRecord => ({
      profile: DEMO_PROFILE,
      kind,
      id,
      createdAt: now,
    })
    const records = [
      ...people.map((person) => record('user', person.id)),
      ...made.map((group) => record('group', group.id)),
      ...history.teams.map((team) => record('team', team.name)),
      ...history.flows.map((flow) => record('flow', flow.slug)),
      ...history.instances.map((instance) => record('instance', instance.id)),
      ...history.grants.map((grant) => record('grant', grantRecordId(grant))),
    ]
    await appendSeedRun(pool, history.operations, records, {
      history: true,
      beside: async (client) => {
        const store = postgresFiles(pool)
        for (const { file, bytes, by, at } of history.files) {
          await insertFile(client, file, by, at)
          await store.put(client, file.id, bytes)
        }
        // The demo shows what agents did. No key goes with them, so nobody can use one.
        for (const { id, lastUsedAt } of history.agents) {
          await client.query(
            "insert into agent_keys (agent, secret_hash, last_used_at) values ($1, '', $2)",
            [id, lastUsedAt]
          )
        }
      },
    })
    await readTheOldNews(pool, history.news)
    await nameTheFirstAccount(config, pool, users.laura)
    return {
      profile: DEMO_PROFILE,
      alreadySeeded: false,
      organization: ORGANIZATION,
      run,
      users: people,
      teams: history.teams,
      groups: made,
      flows: history.flows.map((flow) => ({
        ...flow,
        url: `${config.publicUrl}/?flow=${encodeURIComponent(flow.slug)}`,
      })),
      instances: history.instances,
      records: records.length,
    }
  } catch (error) {
    // The transaction left nothing in the store, so nobody stays in the
    // directory either.
    for (const id of Object.values(groups)) await deleteDirectoryGroup(config, id)
    for (const id of Object.values(users)) await deleteDirectoryUser(config, id)
    throw error
  }
}

/** Six months of history would arrive as news, so the demo people have read what news.ts says (VT-11). */
async function readTheOldNews(pool: Pool, news: readonly PersonNews[]): Promise<void> {
  await pool.query(
    `insert into notification_marks (principal, seq)
     select read.person, events.seq
     from unnest($1::text[], $2::text[]) read (person, operation)
     join events on events.operation_id = read.operation
     on conflict (principal) do nothing`,
    [news.map(({ person }) => person), news.map(({ through }) => through)]
  )
  const reads = news.flatMap(({ person, read }) => read.map((id) => [person, id] as const))
  await pool.query(
    `insert into notification_reads (principal, id)
     select * from unnest($1::text[], $2::text[]) on conflict do nothing`,
    [reads.map(([person]) => person), reads.map(([, id]) => id)]
  )
}

/** The name that `coforms init` gives the first account, when nobody gave it one. */
const FIRST_ACCOUNT = 'CoForms Administrator'

/**
 * The first account of an installation is a technical one. In the demo
 * directory it gets the name of a person, so no list of colleagues shows it as
 * a product. A real directory is not touched (ID-6).
 */
async function nameTheFirstAccount(config: Config, pool: Pool, manager: string): Promise<void> {
  if (!isDemo(config)) return
  await pool.query(
    'update demo_people set display_name = $2, title = $3, manager_id = $4 where display_name = $1',
    [FIRST_ACCOUNT, FIRST_PERSON.displayName, FIRST_PERSON.title, manager]
  )
}

/** Nothing for the plain names, then `-2`, `-3` and so on. */
function firstFree(isFree: (suffix: string) => boolean): string {
  for (let turn = 1; ; turn += 1) {
    const suffix = turn === 1 ? '' : `-${turn}`
    if (isFree(suffix)) return suffix
  }
}

/**
 * What the flows and the teams add to their names. A cleared demo keeps its
 * names, because its events stay on the log and stay hidden (DE-4, I4), so the
 * next one takes new names. A real flow or team keeps its own.
 */
async function storeSuffix(pool: Pool, seeded: readonly string[]): Promise<string> {
  const held = await pool.query<{ slug: string }>(
    'select slug from flows union select slug from teams'
  )
  const taken = new Set([...seeded, ...held.rows.map((row) => row.slug)])
  const names = [...Object.values(FLOWS).map((flow) => flow.key), ...Object.keys(TEAMS)]
  return firstFree((suffix) => names.every((name) => !taken.has(`${name}${suffix}`)))
}

/** What the people and the groups add, when the directory already holds one of them (ID-6). */
async function directorySuffix(config: Config): Promise<string> {
  const people = await listDirectoryUsers(config)
  const addresses = new Set(people.map((person) => (person.email ?? '').toLowerCase()))
  const groups = new Set((await listDirectoryGroups(config)).map((group) => group.name))
  return firstFree(
    (suffix) =>
      PEOPLE.every((person) => !addresses.has(addressOf(person, suffix))) &&
      Object.values(GROUPS).every((group) => !groups.has(`${group.name}${suffix}`))
  )
}

/** Stand-in ids for the check of the script. */
function rehearsal(): Pick<ReplayInput, 'users' | 'addresses' | 'groups'> {
  const byKey = Object.fromEntries(PEOPLE.map((person) => [person.key, person.key]))
  const users = byKey as Record<PersonKey, string>
  const groups = Object.fromEntries(Object.keys(GROUPS).map((key) => [key, key]))
  return { users, addresses: users, groups: groups as Record<keyof typeof GROUPS, string> }
}
