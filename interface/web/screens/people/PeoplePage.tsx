// Everybody who can sign in (SCREENS.md 3.11): one table with who they are,
// where they belong, what they may do and what waits on them.

import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useMemo, useState } from 'react'
import type { DirectoryUser } from '../../../client/client.js'
import {
  chiefRole,
  type Directory,
  groupsOf,
  heldRoles,
  type PersonRole,
  rolesOfPerson,
  teamsOf,
  teamWords,
} from '../../data/access.js'
import { useDirectory, useRoles, useUsers } from '../../data/people.js'
import { to } from '../../lib/addresses.js'
import { useSearch } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { FilterBar } from '../../ui/filters.js'
import { PlusIcon } from '../../ui/icons.js'
import { EmptyState, NoAccess, Page, PageHeader } from '../../ui/page.js'
import { None, Person, StatusText } from '../../ui/status.js'
import {
  type DataColumn,
  DataTable,
  NoResult,
  pixel,
  proportional,
  TableOptions,
  useTableSettings,
} from '../../ui/table.js'
import { AddPerson } from './AddPerson.js'
import css from './people.module.css'

/** A person with everything a row says. */
export interface PersonRow {
  readonly user: DirectoryUser
  /** The teams first, then the groups: everybody is in the group of all people. */
  readonly belongs: readonly string[]
  readonly roles: readonly PersonRole[]
  readonly manager: string | undefined
  readonly open: number
}

export const STATUS_OF_PERSON: Readonly<
  Record<string, { readonly label: string; readonly tone: 'success' | 'neutral' | 'accent' }>
> = {
  active: { label: 'Active', tone: 'success' },
  invited: { label: 'Invited', tone: 'accent' },
  disabled: { label: 'Deactivated', tone: 'neutral' },
}
export const statusOfPerson = (user: Pick<DirectoryUser, 'status'>) =>
  STATUS_OF_PERSON[user.status] ?? { label: user.status, tone: 'neutral' as const }

export const openOf = (user: DirectoryUser): number => (user.holding ?? 0) + (user.waiting ?? 0)

export function belongsTo(id: string, directory: Directory): readonly string[] {
  return [
    ...teamsOf(id, directory).map((team) => teamWords(team.name)),
    ...groupsOf(id, directory).map((group) => group.name),
  ]
}

/** The first of several names and how many more there are. */
export function Several({ names }: { readonly names: readonly string[] }): ReactNode {
  if (names.length === 0) return <None />
  return (
    <span className={css.several} title={names.join(', ')}>
      <span className="truncate">{names[0]}</span>
      {names.length > 1 ? <span className={css.quiet}>{`+${names.length - 1}`}</span> : null}
    </span>
  )
}

/** In a list of everybody the reader has a name too, or nobody finds the row. */
function Name({ user }: { readonly user: DirectoryUser }): ReactNode {
  const { me } = useSession()
  return <Person name={user.id === me.id ? `${user.displayName} (you)` : user.displayName} strong />
}

const COLUMNS: readonly DataColumn<PersonRow>[] = [
  {
    key: 'name',
    label: 'Name',
    width: proportional(1.3, { minWidth: 190 }),
    wants: 240,
    locked: true,
    sort: 'name',
    cell: ({ user }) => (
      <Link href={to.people(user.id)} color="inherit">
        <Name user={user} />
      </Link>
    ),
  },
  {
    key: 'title',
    label: 'Title',
    width: proportional(1.7, { minWidth: 180 }),
    wants: 360,
    sort: 'title',
    cell: ({ user }) =>
      user.title === undefined ? <None /> : <span title={user.title}>{user.title}</span>,
  },
  {
    key: 'email',
    label: 'Email',
    width: proportional(1.6, { minWidth: 200 }),
    hidden: true,
    sort: 'email',
    cell: ({ user }) => user.email,
  },
  {
    key: 'manager',
    label: 'Manager',
    width: proportional(1, { minWidth: 140 }),
    wants: 180,
    leaves: 1,
    sort: 'manager',
    cell: ({ manager }) => manager ?? <None />,
  },
  {
    key: 'belongs',
    label: 'Teams and groups',
    width: proportional(1.2, { minWidth: 170 }),
    wants: 240,
    cell: ({ belongs }) => <Several names={belongs} />,
  },
  {
    key: 'role',
    label: 'Role',
    width: pixel(132),
    sort: 'role',
    cell: ({ roles }) => <Several names={[...new Set(roles.map((entry) => entry.role.name))]} />,
  },
  {
    key: 'open',
    label: 'Open work',
    width: pixel(112),
    align: 'end',
    sort: 'open',
    cell: ({ user, open }) =>
      open === 0 ? (
        <None label="Nothing open" />
      ) : (
        <Link href={to.people(user.id)} color="inherit">
          {open.toLocaleString()}
        </Link>
      ),
  },
  {
    key: 'status',
    label: 'Status',
    width: pixel(132),
    sort: 'status',
    cell: ({ user }) => {
      const { label, tone } = statusOfPerson(user)
      return <StatusText status={{ key: label, label, tone }} />
    },
  },
]

const SORT: Readonly<Record<string, (row: PersonRow) => string | number>> = {
  name: ({ user }) => user.displayName,
  title: ({ user }) => user.title ?? '',
  email: ({ user }) => user.email,
  manager: ({ manager }) => manager ?? '',
  role: ({ roles }) => chiefRole(roles) ?? '',
  open: ({ open }) => open,
  status: ({ user }) => statusOfPerson(user).label,
}

const SIZE = 50

export default function PeoplePage(): ReactNode {
  const { can } = useSession()
  const [search, change] = useSearch()
  const users = useUsers()
  const directory = useDirectory()
  const roles = useRoles()
  const settings = useTableSettings('people', COLUMNS)
  const [adding, setAdding] = useState(false)

  const rows = useMemo<readonly PersonRow[] | undefined>(() => {
    // The rows wait for the names of the groups, so that no column fills in late.
    if (users.data === undefined || directory === undefined) return undefined
    if (roles.data === undefined && roles.problem === undefined) return undefined
    const held = heldRoles(roles.data ?? [], directory)
    // What a group of nearly everybody gives says nothing about one person.
    const everybody = new Set(
      directory.groups
        .filter((entry) => entry.members.length * 2 > directory.people.length)
        .map((entry) => entry.id)
    )
    const names = new Map(users.data.map((user) => [user.id, user.displayName]))
    return users.data.map((user) => ({
      user,
      belongs: belongsTo(user.id, directory),
      roles: rolesOfPerson(user.id, held, directory).filter(
        ({ through }) => through?.kind !== 'group' || !everybody.has(through.id)
      ),
      manager: user.managerId === undefined ? undefined : names.get(user.managerId),
      open: user.status === 'disabled' ? 0 : openOf(user),
    }))
  }, [users.data, directory, roles.data, roles.problem])

  const q = search.get('q') ?? ''
  const [group, role, status] = ['group', 'role', 'status'].map((name) => search.get(name) ?? '')
  const sort = search.get('sort') ?? 'name'
  const descending = search.get('order') === 'desc'
  const page = Math.max(1, Number(search.get('page')) || 1)

  const found = useMemo(() => {
    if (rows === undefined) return undefined
    const words = q.trim().toLowerCase()
    const by = SORT[sort] ?? (({ user }: PersonRow) => user.displayName)
    return rows
      .filter(
        ({ user, belongs, roles: own }) =>
          `${user.displayName}\n${user.email}\n${user.title ?? ''}`.toLowerCase().includes(words) &&
          (group === '' || belongs.includes(group as string)) &&
          (role === '' || own.some((entry) => entry.role.key === role)) &&
          (status === '' || user.status === status)
      )
      .sort((one, other) => {
        const [a, b] = [by(one), by(other)]
        const order =
          typeof a === 'number' && typeof b === 'number'
            ? a - b
            : String(a).localeCompare(String(b)) ||
              one.user.displayName.localeCompare(other.user.displayName)
        // An empty cell stands last in both directions.
        if ((a === '') !== (b === '')) return a === '' ? 1 : -1
        return descending ? -order : order
      })
  }, [rows, q, group, role, status, sort, descending])

  if (users.problem?.kind === 'no-access') {
    return (
      <Page header={<PageHeader title="People" />}>
        <NoAccess reason="Only an administrator can see the people of the organization." />
      </Page>
    )
  }
  const clear = (): void => change({ q: null, group: null, role: null, status: null, page: null })
  return (
    <Page
      body="fill"
      header={
        <PageHeader
          title="People"
          acts={
            can('org.grants')
              ? [
                  {
                    label: 'Add person',
                    primary: true,
                    icon: PlusIcon,
                    onClick: () => setAdding(true),
                    mark: 'data-add-person',
                  },
                ]
              : []
          }
        />
      }
    >
      <FilterBar
        search={{
          label: 'Filter people',
          by: 'name, email or title',
          value: q,
          onChange: (text) => change({ q: text, page: null }),
        }}
        filters={[
          {
            key: 'group',
            label: 'Team or group',
            value: group as string,
            options: [
              ...(directory?.teams ?? []).map((team) => teamWords(team.name)),
              ...(directory?.groups ?? []).map((entry) => entry.name),
            ].map((name) => ({ value: name, label: name })),
          },
          {
            key: 'role',
            label: 'Role',
            value: role as string,
            options: (roles.data ?? [])
              .filter((entry) => entry.holders.length > 0)
              .map((entry) => ({ value: entry.key, label: entry.name })),
          },
          {
            key: 'status',
            label: 'Status',
            value: status as string,
            options: ['active', 'invited', 'disabled'].map((key) => ({
              value: key,
              label: STATUS_OF_PERSON[key]?.label ?? key,
            })),
          },
        ]}
        onFilter={(name, value) => change({ [name]: value, page: null })}
        onClear={clear}
        end={<TableOptions settings={settings} columns={COLUMNS} />}
      />
      <DataTable
        label="People"
        rows={found?.slice((page - 1) * SIZE, page * SIZE)}
        rowKey={(row) => row.user.id}
        rowLabel={(row) => row.user.displayName}
        columns={COLUMNS}
        settings={settings}
        href={(row) => to.people(row.user.id)}
        fetching={users.fetching && rows !== undefined}
        problem={users.problem}
        onRetry={() => void users.reload()}
        empty={
          rows?.length === 0 ? (
            <EmptyState
              title="No people"
              description="People appear here when they are added or sign in for the first time."
            />
          ) : (
            <NoResult what="people" onClear={clear} />
          )
        }
        sort={{ key: sort, descending }}
        onSort={(next, down) =>
          change({
            sort: next === 'name' ? null : next,
            order: down ? 'desc' : null,
            page: null,
          })
        }
        page={page}
        size={SIZE}
        total={found?.length}
        onPage={(next) => change({ page: next === 1 ? null : String(next) }, { push: true })}
        phone={({ user, open }) => ({
          title: user.displayName,
          fact:
            user.status !== 'active' ? (
              <StatusText status={{ ...statusOfPerson(user), key: user.status }} />
            ) : open === 0 ? null : (
              <span className={css.quiet}>{`${open} open`}</span>
            ),
          detail: user.title ?? user.email,
        })}
      />
      {adding ? <AddPerson directory={directory} onClose={() => setAdding(false)} /> : null}
    </Page>
  )
}
