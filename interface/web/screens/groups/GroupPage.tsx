// One group or one team (SCREENS.md 3.12): who is in it, the steps that give
// it work and the roles that it carries. Only a team changes here.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useMemo, useState } from 'react'
import { type AuditEntry, readAudit } from '../../../client/client.js'
import {
  administrators,
  type Directory,
  everyUseOf,
  grantsOf,
  heldRoles,
  type Principal,
  principalOf,
  storedOf,
  type Use,
  usesOf,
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
import { useQuery } from '../../lib/query.js'
import { type ScreenProps, useSearch } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { count } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { PlusIcon } from '../../ui/icons.js'
import { InsetTable } from '../../ui/inset.js'
import { EmptyState, ErrorState, Page, PageHeader, TextSkeleton } from '../../ui/page.js'
import { None, When } from '../../ui/status.js'
import { type DataColumn, pixel, proportional } from '../../ui/table.js'
import { AssignRole } from '../access/AssignRole.js'
import { HeldTable } from '../access/HeldTable.js'
import { History } from '../people/History.js'
import { PeopleField, PrincipalName, RecordPage, useDone } from '../people/parts.js'

interface Member {
  readonly principal: Principal
  /** As the team stores it: a removal names it the same way. */
  readonly stored: string
  readonly about: string
  readonly added: { readonly at: number; readonly by: string } | undefined
}

/** When each member came in and who added them, from the audit log. */
function addedBy(entries: readonly AuditEntry[]): ReadonlyMap<string, Member['added']> {
  const found = new Map<string, Member['added']>()
  for (const entry of entries) {
    const before = Array.isArray(entry.before) ? (entry.before as readonly string[]) : []
    const after = Array.isArray(entry.after) ? (entry.after as readonly string[]) : []
    for (const member of after) {
      // The newest entry comes first, and only the last time in counts.
      if (before.includes(member) || found.has(member)) continue
      found.set(member, { at: entry.at, by: entry.actor?.displayName ?? 'CoForms' })
    }
  }
  return found
}

export default function GroupPage({ params }: ScreenProps): ReactNode {
  const id = params.id ?? ''
  const directory = useDirectory()
  const teams = useTeams()
  const group = directory?.groups.find((entry) => entry.id === id)
  const team = directory?.teams.find((entry) => entry.name === id)
  if (teams.problem !== undefined && teams.data === undefined) {
    return (
      <Page header={<PageHeader title="Team" />}>
        <ErrorState problem={teams.problem} what="The team" onRetry={() => void teams.reload()} />
      </Page>
    )
  }
  if (directory === undefined) {
    return (
      <RecordPage parent={{ label: 'Groups and teams', href: to.groups() }} title="Team">
        <TextSkeleton lines={8} />
      </RecordPage>
    )
  }
  if (group === undefined && team === undefined) {
    return (
      <Page header={<PageHeader title="Team" />}>
        <EmptyState
          title="This group or team does not exist, or you do not have access to it"
          action={<Button label="Go to Groups and teams" href={to.groups()} />}
        />
      </Page>
    )
  }
  return (
    <SetRecord
      key={id}
      principal={principalOf(group === undefined ? `team:${id}` : `group:${id}`, directory)}
      members={group?.members.map((member) => member.id) ?? team?.members ?? []}
      directory={directory}
    />
  )
}

function SetRecord(props: {
  readonly principal: Principal
  readonly members: readonly string[]
  readonly directory: Directory
}): ReactNode {
  const { principal, members, directory } = props
  const { can } = useSession()
  const [search, change] = useSearch()
  const admin = can('org.grants')
  const isTeam = principal.kind === 'team'
  const mayChange = isTeam && can('org.teams')
  const forms = useFormSteps(admin)
  const roles = useRoles(admin)
  const log = useQuery(admin && isTeam ? ['audit', 'team', principal.id] : null, () =>
    readAudit(
      undefined,
      TEAM,
      undefined,
      principal.id,
      undefined,
      undefined,
      undefined,
      undefined,
      200
    )
  )
  const post = useChange()
  const done = useDone()
  const [asking, setAsking] = useState<'people' | 'role' | undefined>(undefined)

  const assigned = usesOf(principal, forms.data ?? [])
  const uses = everyUseOf(principal, forms.data ?? [], grantsOf(roles.data ?? []))
  const all = useMemo(() => heldRoles(roles.data ?? [], directory), [roles.data, directory])
  const held = all.filter((entry) => entry.principal.key === principal.key)
  const added = useMemo(() => addedBy(log.data?.items ?? []), [log.data])
  const rows = members.map((stored): Member => {
    const member = principalOf(stored, directory)
    const person = directory.people.find((entry) => entry.id === member.id)
    const group = directory.groups.find((entry) => entry.id === member.id)
    return {
      principal: member,
      stored,
      about:
        person?.title ?? person?.email ?? count(group?.members.length ?? 0, 'person', 'people'),
      added: added.get(stored),
    }
  })
  const remove = (member: Member): ReactNode => (
    <Button
      label={`Remove ${member.principal.name}`}
      size="sm"
      variant="ghost"
      data-remove-member=""
      clickAction={async () => {
        const at = { team: principal.id, member: member.stored }
        const problem = await post(TEAM, { ...at, change: 'member-removed' })
        done(problem, `${member.principal.name} is no longer in ${principal.name}`, () =>
          post(TEAM, { ...at, change: 'member-added' })
        )
      }}
    >
      Remove
    </Button>
  )
  const columns: readonly DataColumn<Member>[] = [
    {
      key: 'name',
      label: 'Name',
      width: proportional(1.2, { minWidth: 180 }),
      cell: (row) => <PrincipalName principal={row.principal} />,
    },
    {
      key: 'about',
      label: 'Title',
      width: proportional(1.6, { minWidth: 180 }),
      cell: (row) => <span title={row.about}>{row.about}</span>,
    },
    ...(added.size === 0
      ? []
      : [
          {
            key: 'added',
            label: 'Added',
            width: pixel(112),
            cell: (row: Member) => <When at={row.added?.at} />,
          },
          {
            key: 'by',
            label: 'Added by',
            width: proportional(0.9, { minWidth: 130 }),
            cell: (row: Member) => row.added?.by ?? <None />,
          },
        ]),
    ...(mayChange
      ? [
          {
            key: 'actions',
            label: '',
            width: pixel(96),
            align: 'end' as const,
            cell: remove,
          },
        ]
      : []),
  ]
  const tab = search.get('tab') ?? 'members'
  return (
    <RecordPage
      parent={{
        label: 'Groups and teams',
        href: `${to.groups()}${isTeam && admin ? '?kind=teams' : ''}`,
      }}
      title={principal.name}
      facts={[
        isTeam ? 'Team' : 'Group from your sign-in provider. Its members are changed there.',
        count(members.length, 'member'),
      ]}
      acts={[
        ...(admin ? [{ label: 'Assign role', onClick: () => setAsking('role') }] : []),
        ...(mayChange
          ? [
              {
                label: 'Add people',
                primary: true,
                icon: PlusIcon,
                onClick: () => setAsking('people'),
                mark: 'data-add-members' as const,
              },
            ]
          : []),
      ]}
      {...(admin
        ? {
            tabs: {
              label: 'Parts',
              value: tab,
              onChange: (next: string) => change({ tab: next === 'members' ? null : next }),
              items: [
                { key: 'members', label: 'Members', count: members.length },
                {
                  key: 'uses',
                  label: 'Used in',
                  count:
                    forms.data === undefined || roles.data === undefined
                      ? undefined
                      : new Set(uses.map((use) => use.slug)).size,
                },
                {
                  key: 'access',
                  label: 'Access',
                  count: roles.data === undefined ? undefined : held.length,
                },
                ...(isTeam ? [{ key: 'history', label: 'History' }] : []),
              ],
            },
          }
        : {})}
      banner={
        members.length === 0 && assigned.length > 0 ? (
          <Banner
            container="section"
            status="warning"
            title="Nobody is in this team, and forms assign work to it"
            description={`${assigned.map((use) => `${use.title}, ${use.stepName}`).join('; ')}. Requests that reach these steps have no assignee.`}
          />
        ) : null
      }
    >
      {tab === 'uses' ? (
        <UsesTable uses={uses} name={principal.name} />
      ) : tab === 'access' ? (
        held.length === 0 ? (
          <EmptyState
            compact
            title="No roles"
            description={`The people in this ${principal.kind} have only the roles of their own.`}
          />
        ) : (
          <HeldTable
            label={`Roles of ${principal.name}`}
            rows={held}
            without="principal"
            last={administrators(all)}
          />
        )
      ) : tab === 'history' ? (
        <History directory={directory} target={principal.id} type={TEAM} empty="No changes" />
      ) : members.length === 0 ? (
        <EmptyState
          compact
          title="No members"
          description={
            isTeam
              ? 'Work that a form assigns to this team waits until somebody is in it.'
              : 'Add people in your sign-in provider.'
          }
          action={
            mayChange ? (
              <Button label="Add people" onClick={() => setAsking('people')} />
            ) : undefined
          }
        />
      ) : (
        <InsetTable
          label="Members"
          rows={rows}
          rowKey={(row) => row.stored}
          columns={columns}
          phone={(row) => ({
            title: <PrincipalName principal={row.principal} />,
            detail: row.about,
            fact: mayChange ? remove(row) : undefined,
          })}
        />
      )}
      {asking === 'people' ? (
        <AddMembers
          team={principal}
          members={rows.map((row) => row.principal.key)}
          directory={directory}
          onClose={() => setAsking(undefined)}
        />
      ) : null}
      {asking === 'role' ? (
        <AssignRole
          roles={roles.data ?? []}
          directory={directory}
          principal={principal}
          onClose={() => setAsking(undefined)}
        />
      ) : null}
    </RecordPage>
  )
}

function UsesTable(props: { readonly uses: readonly Use[]; readonly name: string }): ReactNode {
  if (props.uses.length === 0) {
    return (
      <EmptyState
        compact
        title="Not used in a form"
        description={`No published form assigns work to ${props.name} or gives them a right.`}
      />
    )
  }
  return (
    <InsetTable
      label="Used in"
      rows={props.uses}
      rowKey={(use) => `${use.slug} ${use.step} ${use.as}`}
      columns={[
        {
          key: 'form',
          label: 'Form',
          width: proportional(1.4, { minWidth: 180 }),
          cell: (use) => (
            <Link href={to.editForm(use.slug, 'workflow')} color="inherit">
              {use.title}
            </Link>
          ),
        },
        {
          key: 'step',
          label: 'Step',
          width: proportional(1.2, { minWidth: 140 }),
          cell: (use) => use.stepName,
        },
        { key: 'as', label: 'How', width: pixel(160), cell: (use) => use.as },
      ]}
      phone={(use) => ({
        title: use.title,
        detail: `${use.as}, ${use.stepName}`,
        href: to.editForm(use.slug, 'workflow'),
      })}
    />
  )
}

function AddMembers(props: {
  readonly team: Principal
  readonly members: readonly string[]
  readonly directory: Directory
  readonly onClose: () => void
}): ReactNode {
  const { team } = props
  const post = useChange()
  const done = useDone()
  const [people, setPeople] = useState<readonly Principal[]>([])
  const without = useMemo(() => new Set(props.members), [props.members])
  return (
    <ActionDialog
      open
      title={`Add people to ${team.name}`}
      description="They can take the open work of the team at once."
      onClose={props.onClose}
      action={{
        label: 'Add people',
        disabled: people.length === 0,
        onAction: async () => {
          const payloads = (change: string) =>
            people.map((person) => ({ team: team.id, change, member: storedOf(person) }))
          const problem = await post(TEAM, ...payloads('member-added'))
          if (problem === undefined) {
            done(
              undefined,
              `${people.length === 1 ? people[0]?.name : count(people.length, 'person', 'people')} added to ${team.name}`,
              () => post(TEAM, ...payloads('member-removed'))
            )
          }
          return problem
        },
      }}
    >
      <PeopleField
        label="People"
        directory={props.directory}
        value={people}
        onChange={setPeople}
        without={without}
      />
    </ActionDialog>
  )
}
