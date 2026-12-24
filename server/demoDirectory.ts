// Issue #291, ID-7, ADR 0016: the demo directory. It answers the same calls as
// the Keycloak client (server/keycloak.ts) from PostgreSQL, for an evaluation
// without Keycloak. It holds no credential: a visitor chooses a person. The
// log stays the truth for domain state (I4); these tables hold only what the
// identity provider would hold.

import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import type { Config } from './config.js'
import {
  type AdministratorInput,
  type CreateDirectoryUserInput,
  type CreatedDirectoryUser,
  type DirectoryGroup,
  type DirectoryUser,
  DirectoryUserExistsError,
} from './keycloak.js'

/** The pools of the directory, by database URL. The interface passes a configuration, not a pool. */
const pools = new Map<string, Pool>()

/** Use an open pool for the directory of a configuration, until `releaseDirectoryPool`. */
export function useDirectoryPool(config: Config, pool: Pool): void {
  pools.set(config.databaseUrl, pool)
}

/** Forget a pool that is about to close. Another pool under the same URL stays. */
export function releaseDirectoryPool(config: Config, pool: Pool): void {
  if (pools.get(config.databaseUrl) === pool) pools.delete(config.databaseUrl)
}

/** The pool of a configuration. An own pool lets a finished command exit. */
function poolOf(config: Config): Pool {
  const open = pools.get(config.databaseUrl)
  if (open !== undefined) return open
  const pool = new Pool({ connectionString: config.databaseUrl, max: 2, allowExitOnIdle: true })
  // An idle connection that the database drops is replaced on the next call.
  pool.on('error', () => undefined)
  pools.set(config.databaseUrl, pool)
  return pool
}

/** One row of `demo_people`. */
type PersonRow = {
  readonly id: string
  readonly email: string
  readonly display_name: string
  readonly title: string | null
  readonly manager_id: string | null
  readonly disabled: boolean
}

const PERSON_COLUMNS = 'id, email, display_name, title, manager_id, disabled'

/** One address, and not a list of them, in a domain that no mail server serves (RFC 2606, RFC 6761, RFC 6762). */
const UNSERVED =
  /^[^\s@,;:<>()"]+@([\w-]+\.)*(example\.(com|net|org)|example|test|invalid|localhost|local)$/i

/** An address that may belong to somebody. */
export class DirectoryAddressRefused extends Error {
  constructor() {
    super('a demo takes an address of an example domain, such as name@example.org')
  }
}

/**
 * Create one person. The address is unique, as in Keycloak. There is no
 * password. Every visitor of a demo can do this, and the demo sends mail with
 * words that a visitor chose, so the address is one that reaches nobody.
 */
export async function createDirectoryUser(
  config: Config,
  input: CreateDirectoryUserInput
): Promise<CreatedDirectoryUser> {
  if (!UNSERVED.test(input.email)) throw new DirectoryAddressRefused()
  const id = randomUUID()
  const inserted = await poolOf(config).query(
    `insert into demo_people (id, email, display_name, title, manager_id)
     values ($1, $2, $3, $4, $5)
     on conflict do nothing`,
    [id, input.email, input.displayName, input.title || null, input.managerId || null]
  )
  if (inserted.rowCount === 0) throw new DirectoryUserExistsError(input.email)
  return { id, temporaryPassword: '' }
}

/** Create the first administrator, or return the person who has the address (DE-1). */
export async function ensureAdministrator(
  config: Config,
  input: AdministratorInput
): Promise<string> {
  const name = `${input.firstName ?? 'CoForms'} ${input.lastName ?? 'Administrator'}`.trim()
  const pool = poolOf(config)
  await pool.query(
    `insert into demo_people (id, email, display_name, title) values ($1, $2, $3, 'Administrator')
     on conflict do nothing`,
    [randomUUID(), input.email, name]
  )
  const found = await pool.query<{ id: string }>(
    'update demo_people set disabled = false where lower(email) = lower($1) returning id',
    [input.email]
  )
  return found.rows[0].id
}

export async function deleteDirectoryUser(config: Config, id: string): Promise<void> {
  await poolOf(config).query('delete from demo_people where id = $1', [id])
}

export async function listDirectoryUsers(config: Config): Promise<readonly DirectoryUser[]> {
  const people = await poolOf(config).query<PersonRow>(
    `select ${PERSON_COLUMNS} from demo_people order by position`
  )
  return people.rows.map(userOf)
}

export async function directoryUser(
  config: Config,
  id: string
): Promise<DirectoryUser | undefined> {
  const person = await poolOf(config).query<PersonRow>(
    `select ${PERSON_COLUMNS} from demo_people where id = $1`,
    [id]
  )
  return person.rows[0] === undefined ? undefined : userOf(person.rows[0])
}

export async function disableDirectoryUser(config: Config, id: string): Promise<void> {
  await poolOf(config).query('update demo_people set disabled = true where id = $1', [id])
}

export async function listDirectoryGroups(config: Config): Promise<readonly DirectoryGroup[]> {
  const pool = poolOf(config)
  const groups = await pool.query<{ id: string; name: string }>(
    'select id, name from demo_groups order by position'
  )
  const members = await pool.query<{
    group_id: string
    id: string
    display_name: string
    email: string
  }>(
    `select m.group_id, p.id, p.display_name, p.email
     from demo_memberships m join demo_people p on p.id = m.person_id
     order by p.position`
  )
  return groups.rows.map((group) => ({
    id: group.id,
    name: group.name,
    path: `/${group.name}`,
    members: members.rows
      .filter((member) => member.group_id === group.id)
      .map((member) => ({
        id: member.id,
        displayName: member.display_name,
        email: member.email,
      })),
  }))
}

export async function directoryGroupMembers(
  config: Config,
  groupIds: Iterable<string>
): Promise<ReadonlyMap<string, readonly string[]>> {
  const members = new Map<string, string[]>()
  for (const id of groupIds) members.set(id, [])
  if (members.size === 0) return members
  const found = await poolOf(config).query<{ group_id: string; person_id: string }>(
    `select m.group_id, m.person_id
     from demo_memberships m join demo_people p on p.id = m.person_id
     where m.group_id = any($1::text[]) order by p.position`,
    [[...members.keys()]]
  )
  for (const row of found.rows) members.get(row.group_id)?.push(row.person_id)
  return members
}

export async function directoryGroupsOfUser(
  config: Config,
  userId: string
): Promise<readonly string[]> {
  const groups = await poolOf(config).query<{ group_id: string }>(
    'select group_id from demo_memberships where person_id = $1',
    [userId]
  )
  // The synchronization records groups in this order, so a sign-in changes nothing.
  return groups.rows.map((row) => row.group_id).sort()
}

export async function createDirectoryGroup(
  config: Config,
  name: string
): Promise<{ readonly id: string; readonly name: string }> {
  const id = randomUUID()
  const inserted = await poolOf(config).query(
    'insert into demo_groups (id, name) values ($1, $2) on conflict do nothing',
    [id, name]
  )
  if (inserted.rowCount === 0) throw new Error(`the demo directory already holds the group ${name}`)
  return { id, name }
}

export async function addGroupMember(
  config: Config,
  groupId: string,
  userId: string
): Promise<void> {
  await poolOf(config).query(
    `insert into demo_memberships (group_id, person_id) values ($1, $2) on conflict do nothing`,
    [groupId, userId]
  )
}

export async function deleteDirectoryGroup(config: Config, id: string): Promise<void> {
  await poolOf(config).query('delete from demo_groups where id = $1', [id])
}

/** Fail when the directory cannot be read (DE-3). */
export async function checkDirectory(config: Config): Promise<void> {
  await poolOf(config).query('select 1 from demo_people limit 1')
}

/** One person as the directory interface shows a user. */
function userOf(row: PersonRow): DirectoryUser {
  return {
    id: row.id,
    displayName: row.display_name,
    email: row.email,
    status: row.disabled ? 'disabled' : 'active',
    groups: [],
    ...(row.manager_id === null ? {} : { managerId: row.manager_id }),
    ...(row.title === null ? {} : { title: row.title }),
  }
}
