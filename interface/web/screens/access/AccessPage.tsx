// Roles and access (SCREENS.md 3.13): who can do what, and why. Three views:
// the roles, one person on one form, and the access that no role names.

import { Button } from '@astryxdesign/core/Button'
import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useMemo, useState } from 'react'
import type { Role } from '../../../client/client.js'
import { administrators, CUSTOM_ROLE, heldRoles } from '../../data/access.js'
import { useDirectory, useRoles } from '../../data/people.js'
import { to } from '../../lib/addresses.js'
import { navigate, usePath, useSearch } from '../../lib/router.js'
import { count } from '../../lib/words.js'
import { ViewTabs } from '../../ui/filters.js'
import { EmptyState, ErrorState, NoAccess, Page, PageHeader, TextSkeleton } from '../../ui/page.js'
import {
  type DataColumn,
  DataTable,
  pixel,
  proportional,
  useTableSettings,
} from '../../ui/table.js'
import { AssignRole } from './AssignRole.js'
import css from './access.module.css'
import { CheckAccess } from './CheckAccess.js'
import { HeldTable } from './HeldTable.js'

export const LEVEL: Readonly<Record<string, string>> = {
  organization: 'Organization',
  form: 'Forms',
  step: 'Steps of a form',
}

const holders = (role: Role): number => new Set(role.holders.map((h) => h.principal.id)).size

const COLUMNS: readonly DataColumn<Role>[] = [
  {
    key: 'name',
    label: 'Role',
    width: pixel(200),
    locked: true,
    cell: (role) => (
      <Link href={to.role(role.key)} color="inherit">
        <strong className={css.strong}>{role.name}</strong>
      </Link>
    ),
  },
  {
    key: 'allows',
    label: 'What it allows',
    width: proportional(1, { minWidth: 320 }),
    cell: (role) => <span title={role.description}>{role.description}</span>,
  },
  {
    key: 'level',
    label: 'Applies to',
    width: pixel(160),
    cell: (role) => LEVEL[role.level] ?? role.level,
  },
  {
    key: 'holders',
    label: 'Holders',
    width: pixel(112),
    align: 'end',
    cell: (role) =>
      holders(role) === 0 ? (
        <span className={css.quiet}>Nobody</span>
      ) : (
        holders(role).toLocaleString()
      ),
  },
]

export default function AccessPage(): ReactNode {
  const path = usePath()
  const [search] = useSearch()
  const roles = useRoles()
  const directory = useDirectory()
  const settings = useTableSettings('roles', COLUMNS)
  const [assigning, setAssigning] = useState(false)
  const held = useMemo(
    () => (directory === undefined ? undefined : heldRoles(roles.data ?? [], directory)),
    [roles.data, directory]
  )
  if (roles.problem?.kind === 'no-access') {
    return (
      <Page header={<PageHeader title="Roles and access" />}>
        <NoAccess reason="Only an administrator can see who has access to what." />
      </Page>
    )
  }
  const others = held?.filter((entry) => entry.role.key === CUSTOM_ROLE)
  const view = path.endsWith('/check')
    ? 'check'
    : search.get('tab') === 'other' && others !== undefined
      ? 'other'
      : 'roles'
  const named = roles.data?.filter((role) => role.key !== CUSTOM_ROLE)
  return (
    <Page
      body={view === 'roles' ? 'fill' : 'scroll'}
      header={
        <PageHeader
          title="Roles and access"
          actions={
            <Button
              label="Assign role"
              variant="primary"
              size="sm"
              onClick={() => setAssigning(true)}
              isDisabled={roles.data === undefined}
              data-assign-role=""
            />
          }
          tabs={
            <ViewTabs
              label="Views"
              value={view}
              onChange={(next) =>
                navigate(
                  next === 'check'
                    ? '/access/check'
                    : next === 'other'
                      ? `${to.access()}?tab=other`
                      : to.access()
                )
              }
              views={[
                { key: 'roles', label: 'Roles', count: named?.length },
                { key: 'check', label: 'Check access' },
                ...(others === undefined || others.length === 0
                  ? []
                  : [{ key: 'other', label: 'Other access', count: others.length }]),
              ]}
            />
          }
        />
      }
    >
      {view === 'roles' ? (
        <DataTable
          label="Roles"
          rows={named}
          rowKey={(role) => role.key}
          rowLabel={(role) => role.name}
          columns={COLUMNS}
          settings={settings}
          href={(role) => to.role(role.key)}
          problem={roles.problem}
          onRetry={() => void roles.reload()}
          empty={<EmptyState title="No roles" />}
          page={1}
          size={50}
          total={named?.length}
          onPage={() => undefined}
          phone={(role) => ({
            title: role.name,
            detail: role.description,
            fact: <span className={css.quiet}>{holders(role)}</span>,
          })}
        />
      ) : (
        <div className={css.body}>
          {roles.problem !== undefined && roles.data === undefined ? (
            <ErrorState
              problem={roles.problem}
              what="The access"
              onRetry={() => void roles.reload()}
            />
          ) : directory === undefined || roles.data === undefined || held === undefined ? (
            <TextSkeleton lines={6} />
          ) : view === 'check' ? (
            <CheckAccess roles={roles.data} directory={directory} />
          ) : (
            <>
              <p className={css.lead}>
                {`${count(others?.length ?? 0, 'grant')} that ${others?.length === 1 ? 'matches' : 'match'} no role. Assign a role instead where one fits.`}
              </p>
              <HeldTable
                label="Other access"
                rows={others ?? []}
                without="role"
                last={administrators(held)}
              />
            </>
          )}
        </div>
      )}
      {assigning ? (
        <AssignRole
          roles={roles.data ?? []}
          directory={directory}
          onClose={() => setAssigning(false)}
        />
      ) : null}
    </Page>
  )
}
