// One person (SCREENS.md 3.11): what waits on them, what they may do and why,
// what they did, and at the side who they are.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { CheckboxList, CheckboxListItem } from '@astryxdesign/core/CheckboxList'
import { Link } from '@astryxdesign/core/Link'
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useMemo, useState } from 'react'
import type { DirectoryUser, Submission } from '../../../client/client.js'
import {
  administrators,
  type Directory,
  groupsOf,
  heldRoles,
  principalOf,
  rolesOfPerson,
  teamsOf,
  teamWords,
  usesOf,
} from '../../data/access.js'
import {
  TEAM,
  useChange,
  useDirectory,
  useFormSteps,
  useOpenWork,
  useRoles,
  useUsers,
} from '../../data/people.js'
import { to } from '../../lib/addresses.js'
import { type ScreenProps, useSearch } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { count, humanize, statusOf } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { EmptyState, ErrorState, NoAccess, Page, PageHeader, TextSkeleton } from '../../ui/page.js'
import { Due, None, StatusText } from '../../ui/status.js'
import { type DataColumn, pixel, proportional, usePhone } from '../../ui/table.js'
import { AssignRole } from '../access/AssignRole.js'
import { HeldTable } from '../access/HeldTable.js'
import { DeactivateDialog, type Left, Numbers } from './Deactivate.js'
import { History } from './History.js'
import { openOf, statusOfPerson } from './PeoplePage.js'
import { BigAvatar, Dot, RecordPage, RecordTable } from './parts.js'
import css from './people.module.css'
import { ReassignDialog, type Refused, RefusedList } from './Reassign.js'

type Asking = 'role' | 'team' | 'reassign' | 'deactivate' | undefined

export default function PersonPage({ params }: ScreenProps): ReactNode {
  const id = params.id ?? ''
  const users = useUsers()
  const directory = useDirectory()
  const user = users.data?.find((entry) => entry.id === id)
  if (users.problem?.kind === 'no-access') {
    return (
      <Page header={<PageHeader title="Person" />}>
        <NoAccess reason="Only an administrator can see the people of the organization." />
      </Page>
    )
  }
  if (users.problem !== undefined && users.data === undefined) {
    return (
      <Page header={<PageHeader title="Person" />}>
        <ErrorState problem={users.problem} what="The person" onRetry={() => void users.reload()} />
      </Page>
    )
  }
  if (users.data === undefined || directory === undefined) {
    return (
      <RecordPage parent={{ label: 'People', href: to.people() }} title="Person">
        <TextSkeleton lines={8} />
      </RecordPage>
    )
  }
  if (user === undefined) {
    return (
      <Page header={<PageHeader title="Person" />}>
        <EmptyState
          title="This person does not exist"
          action={<Button label="Go to People" href={to.people()} />}
        />
      </Page>
    )
  }
  return <PersonRecord key={id} user={user} users={users.data} directory={directory} />
}

function PersonRecord(props: {
  readonly user: DirectoryUser
  readonly users: readonly DirectoryUser[]
  readonly directory: Directory
}): ReactNode {
  const { user, directory } = props
  const { me, can } = useSession()
  const phone = usePhone()
  const toast = useToast()
  const [search, change] = useSearch()
  const roles = useRoles()
  const work = useOpenWork(user.id)
  const forms = useFormSteps()
  const [asking, setAsking] = useState<Asking>(undefined)
  const [left, setLeft] = useState<Left | undefined>(undefined)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [refused, setRefused] = useState<readonly Refused[]>([])
  const [side, setSide] = useState<'did' | 'about'>('did')

  const held = useMemo(() => heldRoles(roles.data ?? [], directory), [roles.data, directory])
  const own = rolesOfPerson(user.id, held, directory)
  const principal = principalOf(`user:${user.id}`, directory)
  const uses = usesOf(principal, forms.data ?? [])
  const rows = work.data?.items
  const open = work.data?.total ?? openOf(user)
  const active = user.status !== 'disabled'
  const status = statusOfPerson(user)
  const last = administrators(held)
  const movable = (rows ?? []).filter((row) => can('task.reassign', row.flowSlug))
  const picked = movable.filter((row) => chosen.has(row.id))
  const tab = search.get('tab') ?? (phone ? 'details' : 'work')

  const details = <PersonDetails {...props} />
  const copy = (text: string, done: string): void =>
    void navigator.clipboard.writeText(text).then(() => toast({ body: done }))
  const lastAdministrator = last.size === 1 && last.has(principal.key)
  const menu = [
    ...(can('org.teams') && active
      ? [{ label: 'Add to a team', onClick: () => setAsking('team') }]
      : []),
    { label: 'Check access', href: to.checkAccess({ person: user.id }) },
    { label: 'Copy email', onClick: () => copy(user.email, 'Email copied') },
    { label: 'Copy ID', onClick: () => copy(user.id, 'ID copied') },
    // Nobody ends their own sign-in, and one administrator stays.
    ...(active && user.id !== me.id && !lastAdministrator
      ? [
          { type: 'divider' as const },
          {
            label: 'Deactivate',
            variant: 'destructive' as const,
            onClick: () => setAsking('deactivate'),
          },
        ]
      : []),
  ]

  return (
    <RecordPage
      parent={{ label: 'People', href: to.people() }}
      title={user.displayName}
      mark={<BigAvatar name={user.displayName} />}
      badge={
        active && user.status === 'active' ? null : <Dot tone={status.tone}>{status.label}</Dot>
      }
      facts={[...(user.title === undefined ? [] : [user.title]), ...(phone ? [] : [user.email])]}
      actions={
        <>
          {active && !phone ? (
            <Button
              label="Assign role"
              size="sm"
              onClick={() => setAsking('role')}
              data-assign-role=""
            />
          ) : null}
          <MoreMenu
            label={`More about ${user.displayName}`}
            size="sm"
            alignment="end"
            items={
              active && phone
                ? [{ label: 'Assign role', onClick: () => setAsking('role') }, ...menu]
                : menu
            }
          />
        </>
      }
      tabs={{
        label: 'Parts of the person',
        value: tab,
        onChange: (next) => change({ tab: next === (phone ? 'details' : 'work') ? null : next }),
        items: [
          ...(phone ? [{ key: 'details', label: 'Details' }] : []),
          { key: 'work', label: 'Open work', count: open },
          {
            key: 'access',
            label: 'Access',
            count: roles.data === undefined ? undefined : own.length,
          },
          { key: 'activity', label: 'Activity' },
        ],
      }}
      banner={left === undefined ? null : <WhatHappened name={user.displayName} left={left} />}
      side={details}
      sideLabel={`About ${user.displayName}`}
    >
      {tab === 'details' ? (
        details
      ) : tab === 'access' ? (
        roles.problem !== undefined && roles.data === undefined ? (
          <ErrorState
            problem={roles.problem}
            what="The access"
            onRetry={() => void roles.reload()}
            compact
          />
        ) : roles.data === undefined ? (
          <TextSkeleton />
        ) : own.length === 0 ? (
          <EmptyState
            compact
            title="No roles"
            description="Without a role a person can only work on what is assigned to them."
            {...(active
              ? { action: <Button label="Assign role" onClick={() => setAsking('role')} /> }
              : {})}
          />
        ) : (
          <>
            {active ? null : (
              <p className={css.words}>
                These roles have no effect while the person is deactivated.
              </p>
            )}
            <HeldTable
              label={`Roles of ${user.displayName}`}
              rows={own}
              without="principal"
              last={last}
            />
          </>
        )
      ) : tab === 'activity' ? (
        <>
          <div className={css.tools}>
            <SegmentedControl
              label="Which activity"
              size="sm"
              value={side}
              onChange={(next) => setSide(next === 'about' ? 'about' : 'did')}
            >
              <SegmentedControlItem value="did" label="What they did" />
              <SegmentedControlItem value="about" label="Changes to their account" />
            </SegmentedControl>
          </div>
          <History
            key={side}
            directory={directory}
            {...(side === 'did' ? { actor: user.id } : { target: user.id })}
            empty={side === 'did' ? 'No activity yet' : 'No changes yet'}
          />
        </>
      ) : (
        <>
          {refused.length === 0 ? null : <RefusedList refused={refused} />}
          {movable.length === 0 ? null : (
            <div className={css.tools}>
              <Button
                label={
                  picked.length === 0
                    ? `Reassign all ${movable.length}`
                    : `Reassign ${picked.length} selected`
                }
                size="sm"
                onClick={() => setAsking('reassign')}
                data-reassign-work=""
              />
            </div>
          )}
          {work.problem !== undefined && rows === undefined ? (
            <ErrorState
              problem={work.problem}
              what="The open work"
              onRetry={() => void work.reload()}
              compact
            />
          ) : rows === undefined ? (
            <TextSkeleton lines={6} />
          ) : rows.length === 0 ? (
            <EmptyState
              compact
              title="No open work"
              description={
                active ? 'Requests that wait for this person are listed here.' : undefined
              }
            />
          ) : (
            <WorkTable
              person={user.id}
              rows={rows}
              movable={new Set(movable.map((row) => row.id))}
              chosen={chosen}
              onChoose={setChosen}
            />
          )}
          {rows !== undefined && open > rows.length ? (
            <p className={css.quiet}>{`The first ${rows.length} of ${open} by due date.`}</p>
          ) : null}
        </>
      )}
      {asking === 'role' ? (
        <AssignRole
          roles={roles.data ?? []}
          directory={directory}
          principal={principal}
          onClose={() => setAsking(undefined)}
        />
      ) : null}
      {asking === 'team' ? (
        <AddToTeam user={user} directory={directory} onClose={() => setAsking(undefined)} />
      ) : null}
      {asking === 'reassign' ? (
        <ReassignDialog
          rows={picked.length === 0 ? movable : picked}
          from={user.id}
          name={user.displayName}
          directory={directory}
          onClose={() => setAsking(undefined)}
          onDone={(failed) => {
            setRefused(failed)
            setChosen(new Set())
          }}
        />
      ) : null}
      {asking === 'deactivate' ? (
        <DeactivateDialog
          person={user}
          rows={rows}
          uses={uses}
          directory={directory}
          onClose={() => setAsking(undefined)}
          onDone={setLeft}
        />
      ) : null}
    </RecordPage>
  )
}

/** Who the person is: contact, manager, reports, groups and teams. */
function PersonDetails(props: {
  readonly user: DirectoryUser
  readonly users: readonly DirectoryUser[]
  readonly directory: Directory
}): ReactNode {
  const { user, users, directory } = props
  const manager = users.find((entry) => entry.id === user.managerId)
  const reports = users.filter((entry) => entry.managerId === user.id && entry.status === 'active')
  const groups = groupsOf(user.id, directory)
  const teams = teamsOf(user.id, directory)
  const links = (
    all: readonly { readonly key: string; readonly name: string; readonly href: string }[]
  ): ReactNode =>
    all.length === 0 ? (
      <None />
    ) : (
      <span className={css.links}>
        {all.map((entry) => (
          <Link key={entry.key} href={entry.href}>
            {entry.name}
          </Link>
        ))}
      </span>
    )
  return (
    <section aria-label="Details">
      <h2>Details</h2>
      <MetadataList columns="single" label={{ position: 'start', width: 104 }}>
        <MetadataListItem label="Email">
          <Link href={`mailto:${user.email}`}>{user.email}</Link>
        </MetadataListItem>
        <MetadataListItem label="Title">{user.title ?? <None />}</MetadataListItem>
        <MetadataListItem label="Status">
          <Dot tone={statusOfPerson(user).tone}>{statusOfPerson(user).label}</Dot>
        </MetadataListItem>
        <MetadataListItem label="Manager">
          {manager === undefined ? (
            <None label="No manager" />
          ) : (
            <Link href={to.people(manager.id)}>{manager.displayName}</Link>
          )}
        </MetadataListItem>
        {reports.length === 0 ? null : (
          <MetadataListItem label="Manages">
            {links(
              reports.map((entry) => ({
                key: entry.id,
                name: entry.displayName,
                href: to.people(entry.id),
              }))
            )}
          </MetadataListItem>
        )}
        <MetadataListItem label="Teams">
          {links(
            teams.map((team) => ({
              key: team.name,
              name: teamWords(team.name),
              href: to.groups(team.name),
            }))
          )}
        </MetadataListItem>
        <MetadataListItem label="Groups">
          {links(
            groups.map((group) => ({ key: group.id, name: group.name, href: to.groups(group.id) }))
          )}
        </MetadataListItem>
      </MetadataList>
    </section>
  )
}

function WorkTable(props: {
  readonly person: string
  readonly rows: readonly Submission[]
  readonly movable: ReadonlySet<string>
  readonly chosen: Set<string>
  readonly onChoose: (next: Set<string>) => void
}): ReactNode {
  const { person, rows, movable, chosen, onChoose } = props
  const holds = (row: Submission): string =>
    row.holder?.id === person
      ? 'Claimed'
      : row.assigneeCount > 1
        ? `Not claimed, ${count(row.assigneeCount, 'person', 'people')}`
        : 'Not claimed'
  const columns: readonly DataColumn<Submission>[] = [
    {
      key: 'number',
      label: 'Number',
      width: pixel(96),
      cell: (row) => <Link href={to.request(row.number)}>{row.number}</Link>,
    },
    {
      key: 'subject',
      label: 'Subject',
      width: proportional(2, { minWidth: 160 }),
      cell: (row) => (
        <Link href={to.request(row.number)} color="inherit">
          {row.subject}
        </Link>
      ),
    },
    {
      key: 'step',
      label: 'Step',
      width: proportional(1.1, { minWidth: 120 }),
      cell: (row) =>
        row.currentStep === undefined ? <None /> : <span>{humanize(row.currentStep)}</span>,
    },
    {
      key: 'holds',
      label: 'Claimed',
      width: proportional(1, { minWidth: 140 }),
      cell: holds,
    },
    { key: 'due', label: 'Due', width: pixel(148), cell: (row) => <Due at={row.dueAt} /> },
  ]
  return (
    <RecordTable
      label="Open work"
      rows={rows}
      rowKey={(row) => row.id}
      columns={columns}
      {...(movable.size === 0
        ? {}
        : {
            select: {
              can: (row: Submission) => movable.has(row.id),
              label: (row: Submission) => row.number,
              chosen,
              onChoose,
            },
          })}
      phone={(row) => ({
        title: row.subject,
        detail: `${row.number}, ${row.flowTitle ?? humanize(row.flowSlug)}`,
        fact:
          row.dueAt === undefined ? <StatusText status={statusOf(row)} /> : <Due at={row.dueAt} />,
        href: to.request(row.number),
      })}
    />
  )
}

/** What a deactivation did, with the way to what needs somebody now. */
function WhatHappened(props: { readonly name: string; readonly left: Left }): ReactNode {
  const { left, name } = props
  return (
    <div data-deactivated="">
      <Banner
        container="section"
        status={left.alone.length > 0 ? 'warning' : 'success'}
        title={`${name} is deactivated`}
        description={
          <span className={css.links}>
            {left.given === 0 ? null : (
              <span>{`${count(left.given, 'request')} reassigned to ${left.to ?? 'another person'}.`}</span>
            )}
            {left.released.length === 0 ? null : (
              <span>
                {`${count(left.released.length, 'request')} returned to the others who can take ${left.released.length === 1 ? 'it' : 'them'}: `}
                <Numbers rows={left.released} />
              </span>
            )}
            {left.alone.length === 0 ? null : (
              <span>
                {`${count(left.alone.length, 'request')} ${left.alone.length === 1 ? 'has' : 'have'} no assignee now: `}
                <Numbers rows={left.alone} />
              </span>
            )}
            {left.given + left.released.length + left.alone.length === 0 ? (
              <span>They had no work that another person must take.</span>
            ) : null}
          </span>
        }
      />
      {left.refused.length === 0 ? null : <RefusedList refused={left.refused} />}
    </div>
  )
}

function AddToTeam(props: {
  readonly user: DirectoryUser
  readonly directory: Directory
  readonly onClose: () => void
}): ReactNode {
  const { user, directory } = props
  const change = useChange()
  const toast = useToast()
  const held = new Set(teamsOf(user.id, directory).map((team) => team.name))
  const free = directory.teams.filter((team) => !held.has(team.name))
  const [picked, setPicked] = useState<readonly string[]>([])
  return (
    <ActionDialog
      open
      title={`Add ${user.displayName} to a team`}
      onClose={props.onClose}
      action={{
        label: 'Add to team',
        disabled: picked.length === 0,
        onAction: async () => {
          const problem = await change(
            TEAM,
            ...picked.map((team) => ({ team, change: 'member-added', member: user.id }))
          )
          if (problem === undefined) {
            toast({
              body: `${user.displayName} is in ${picked.map((team) => teamWords(team)).join(', ')}`,
            })
          }
          return problem
        },
      }}
    >
      <TeamChoice teams={free} value={picked} onChange={setPicked} />
    </ActionDialog>
  )
}

function TeamChoice(props: {
  readonly teams: Directory['teams']
  readonly value: readonly string[]
  readonly onChange: (next: readonly string[]) => void
}): ReactNode {
  return (
    <CheckboxList
      label="Teams"
      value={[...props.value]}
      onChange={(next: string[]) => props.onChange(next)}
    >
      {props.teams.map((team) => (
        <CheckboxListItem
          key={team.name}
          value={team.name}
          label={teamWords(team.name)}
          description={count(team.members.length, 'person', 'people')}
        />
      ))}
    </CheckboxList>
  )
}
