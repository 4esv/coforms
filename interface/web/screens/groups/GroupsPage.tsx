// Groups and teams (SCREENS.md 3.12). A group comes from the sign-in provider
// and changes there; a team is made here, and a form sends work to either.

import { Button } from '@astryxdesign/core/Button'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useMemo, useState } from 'react'
import {
  type Directory,
  everyUseOf,
  grantsOf,
  type Principal,
  peopleOfTeam,
  principalOf,
  storedOf,
  type Use,
} from '../../data/access.js'
import {
  TEAM,
  useChange,
  useDirectory,
  useFormSteps,
  useRoles,
  useTeams,
} from '../../data/people.js'
import { to } from '../../lib/addresses.js'
import { navigate, useSearch } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { count } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { FilterBar, ViewTabs } from '../../ui/filters.js'
import { PlusIcon } from '../../ui/icons.js'
import { EmptyState, NoAccess, Page, type PageAct, PageHeader } from '../../ui/page.js'
import { None, StatusText } from '../../ui/status.js'
import {
  type DataColumn,
  DataTable,
  NoResult,
  pixel,
  proportional,
  useTableSettings,
} from '../../ui/table.js'
import { Several } from '../people/PeoplePage.js'
import { PeopleField, PrincipalName } from '../people/parts.js'

interface SetRow {
  readonly principal: Principal
  readonly people: readonly string[]
  /** Undefined while the forms and the rights are read: nothing says "No form" before that. */
  readonly uses: readonly Use[] | undefined
}

const formsOf = (uses: readonly Use[]): readonly string[] => [
  ...new Set(uses.map((use) => use.title)),
]

const COLUMNS: readonly DataColumn<SetRow>[] = [
  {
    key: 'name',
    label: 'Name',
    width: proportional(1.3, { minWidth: 220 }),
    locked: true,
    sort: 'name',
    cell: ({ principal }) => <PrincipalName principal={principal} bare />,
  },
  {
    key: 'members',
    label: 'Members',
    width: pixel(112),
    align: 'end',
    sort: 'members',
    cell: ({ people }) =>
      people.length === 0 ? (
        <StatusText status={{ key: 'empty', label: 'Nobody', tone: 'warning' }} />
      ) : (
        people.length.toLocaleString()
      ),
  },
  {
    key: 'who',
    label: 'Who',
    width: proportional(1.6, { minWidth: 200 }),
    cell: ({ people }) => <Several names={people} />,
  },
  {
    key: 'uses',
    label: 'Used in',
    width: proportional(1.4, { minWidth: 180 }),
    sort: 'uses',
    cell: ({ uses }) =>
      uses === undefined ? null : uses.length === 0 ? (
        <None label="No form" />
      ) : (
        <Several names={formsOf(uses)} />
      ),
  },
]

const SORT: Readonly<Record<string, (row: SetRow) => string | number>> = {
  name: ({ principal }) => principal.name,
  members: ({ people }) => people.length,
  uses: ({ uses }) => formsOf(uses ?? []).length,
}
const SIZE = 50

export default function GroupsPage(): ReactNode {
  const { can } = useSession()
  const [search, change] = useSearch()
  const teams = useTeams()
  const directory = useDirectory()
  const admin = can('org.grants')
  const forms = useFormSteps(admin)
  const roles = useRoles(admin)
  const [adding, setAdding] = useState(false)
  const settings = useTableSettings(admin ? 'groups' : 'teams', COLUMNS)

  const kind = !admin || search.get('kind') === 'teams' ? 'teams' : 'groups'
  const q = search.get('q') ?? ''
  const sort = search.get('sort') ?? 'name'
  const descending = search.get('order') === 'desc'
  const rows = useMemo(() => {
    if (directory === undefined) return undefined
    const grants = roles.data === undefined ? undefined : grantsOf(roles.data)
    const make = (stored: string, people: readonly string[]): SetRow => {
      const principal = principalOf(stored, directory)
      return {
        principal,
        people: people.map((id) => principalOf(`user:${id}`, directory).name),
        uses:
          forms.data === undefined || grants === undefined
            ? undefined
            : everyUseOf(principal, forms.data, grants),
      }
    }
    return kind === 'teams'
      ? directory.teams.map((team) => make(`team:${team.name}`, peopleOfTeam(team, directory)))
      : directory.groups.map((group) =>
          make(
            `group:${group.id}`,
            group.members.map((member) => member.id)
          )
        )
  }, [directory, forms.data, roles.data, kind])
  const found = useMemo(() => {
    const words = q.trim().toLowerCase()
    const by = SORT[sort] ?? (({ principal }: SetRow) => principal.name)
    return rows
      ?.filter((row) =>
        [row.principal.name, ...row.people].join('\n').toLowerCase().includes(words)
      )
      .sort((one, other) => {
        const [a, b] = [by(one), by(other)]
        const order =
          typeof a === 'number' && typeof b === 'number'
            ? a - b
            : String(a).localeCompare(String(b))
        return descending ? -order : order
      })
  }, [rows, q, sort, descending])

  if (!admin && !can('org.teams')) {
    return (
      <Page header={<PageHeader title="Groups and teams" />}>
        <NoAccess reason="Only an administrator or a team manager can change who is in a team." />
      </Page>
    )
  }
  const newTeam: PageAct = {
    label: 'New team',
    primary: true,
    icon: PlusIcon,
    onClick: () => setAdding(true),
    mark: 'data-new-team',
  }
  const page = Math.max(1, Number(search.get('page')) || 1)
  return (
    <Page
      body="fill"
      header={
        <PageHeader
          title={admin ? 'Groups and teams' : 'Teams'}
          description={
            kind === 'groups'
              ? 'Groups come from your sign-in provider and are changed there.'
              : 'A team is kept here. A form can assign a step to it, and whoever is in it then can take the work.'
          }
          acts={kind === 'teams' && can('org.teams') ? [newTeam] : []}
          tabs={
            admin ? (
              <ViewTabs
                label="Kind"
                value={kind}
                onChange={(next) =>
                  change(
                    { kind: next === 'groups' ? null : next, q: null, sort: null, order: null },
                    { push: true }
                  )
                }
                views={[
                  { key: 'groups', label: 'Groups', count: directory?.groups.length },
                  { key: 'teams', label: 'Teams', count: directory?.teams.length },
                ]}
              />
            ) : undefined
          }
        />
      }
    >
      <FilterBar
        search={{
          label: kind === 'groups' ? 'Filter groups' : 'Filter teams',
          by: 'name or member',
          value: q,
          onChange: (text) => change({ q: text, page: null }),
        }}
        filters={[]}
        onFilter={() => undefined}
        onClear={() => change({ q: null, page: null })}
      />
      <DataTable
        label={kind === 'teams' ? 'Teams' : 'Groups'}
        rows={found?.slice((page - 1) * SIZE, page * SIZE)}
        rowKey={(row) => row.principal.key}
        rowLabel={(row) => row.principal.name}
        columns={admin ? COLUMNS : COLUMNS.filter((column) => column.key !== 'uses')}
        settings={settings}
        href={(row) => to.groups(row.principal.id)}
        problem={teams.problem}
        onRetry={() => void teams.reload()}
        empty={
          q !== '' ? (
            <NoResult what={kind} onClear={() => change({ q: null })} />
          ) : kind === 'teams' ? (
            <EmptyState
              title="No teams"
              description="A team is a list of people that a form can assign work to."
              action={
                can('org.teams') ? (
                  <Button label="New team" onClick={() => setAdding(true)} />
                ) : undefined
              }
            />
          ) : (
            <EmptyState
              title="No groups"
              description="Groups of your sign-in provider are listed here."
            />
          )
        }
        sort={{ key: sort, descending }}
        onSort={(next, down) =>
          change({ sort: next === 'name' ? null : next, order: down ? 'desc' : null })
        }
        page={page}
        size={SIZE}
        total={found?.length}
        onPage={(next) => change({ page: next === 1 ? null : String(next) }, { push: true })}
        phone={({ principal, people, uses }) => ({
          title: principal.name,
          fact:
            people.length === 0 ? (
              <StatusText status={{ key: 'empty', label: 'Nobody', tone: 'warning' }} />
            ) : null,
          detail: `${count(people.length, 'person', 'people')}${uses === undefined || uses.length === 0 ? '' : `, ${formsOf(uses).length === 1 ? formsOf(uses)[0] : count(formsOf(uses).length, 'form')}`}`,
        })}
      />
      {adding ? <NewTeam directory={directory} onClose={() => setAdding(false)} /> : null}
    </Page>
  )
}

function NewTeam(props: {
  readonly directory: Directory | undefined
  readonly onClose: () => void
}): ReactNode {
  const change = useChange()
  const [name, setName] = useState('')
  const [people, setPeople] = useState<readonly Principal[]>([])
  const team = name.trim()
  return (
    <ActionDialog
      open
      title="New team"
      onClose={props.onClose}
      action={{
        label: 'Create team',
        disabled: team === '',
        onAction: async () => {
          const problem = await change(
            TEAM,
            { team, change: 'created' },
            ...people.map((person) => ({
              team,
              change: 'member-added',
              member: storedOf(person),
            }))
          )
          if (problem === undefined) navigate(to.groups(team))
          return problem
        },
      }}
    >
      <TextInput
        label="Name"
        htmlName="team"
        isRequired
        hasAutoFocus
        autoComplete="off"
        description="Forms use this name. It cannot change later."
        value={name}
        onChange={setName}
      />
      <PeopleField
        label="Members"
        directory={props.directory}
        value={people}
        onChange={setPeople}
      />
    </ActionDialog>
  )
}
