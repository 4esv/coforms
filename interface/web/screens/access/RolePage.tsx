// One role: what it allows in words, and everybody who holds it.

import { Button } from '@astryxdesign/core/Button'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useMemo, useState } from 'react'
import { administrators, byArea, heldRoles, placeWords, scopeWords } from '../../data/access.js'
import { useDirectory, useRoles } from '../../data/people.js'
import { to } from '../../lib/addresses.js'
import { type ScreenProps, useSearch } from '../../lib/router.js'
import { count } from '../../lib/words.js'
import {
  EmptyState,
  ErrorState,
  NoAccess,
  Page,
  PageHeader,
  PageSection,
  TextSkeleton,
} from '../../ui/page.js'
import { NoResult } from '../../ui/table.js'
import { RecordPage } from '../people/parts.js'
import css from '../people/people.module.css'
import { LEVEL } from './AccessPage.js'
import { AssignRole } from './AssignRole.js'
import { HeldTable, useTitleOf } from './HeldTable.js'

export default function RolePage({ params }: ScreenProps): ReactNode {
  const roles = useRoles()
  const directory = useDirectory()
  const titleOf = useTitleOf()
  const [search, change] = useSearch()
  const [assigning, setAssigning] = useState(false)
  const held = useMemo(
    () => (directory === undefined ? [] : heldRoles(roles.data ?? [], directory)),
    [roles.data, directory]
  )
  if (roles.problem !== undefined && roles.data === undefined) {
    return (
      <Page header={<PageHeader title="Role" />}>
        {roles.problem.kind === 'no-access' ? (
          <NoAccess reason="Only an administrator can see who has access to what." />
        ) : (
          <ErrorState problem={roles.problem} what="The role" onRetry={() => void roles.reload()} />
        )}
      </Page>
    )
  }
  const parent = { label: 'Roles and access', href: to.access() }
  if (roles.data === undefined || directory === undefined) {
    return (
      <RecordPage parent={parent} title="Role">
        <TextSkeleton lines={8} />
      </RecordPage>
    )
  }
  const role = roles.data.find((entry) => entry.key === params.role)
  if (role === undefined) {
    return (
      <Page header={<PageHeader title="Role" />}>
        <EmptyState
          title="This role does not exist"
          action={<Button label="Go to Roles and access" href={to.access()} />}
        />
      </Page>
    )
  }
  const q = search.get('q') ?? ''
  const mine = held.filter((entry) => entry.role.key === role.key)
  const rows = mine.filter((entry) =>
    `${entry.principal.name}\n${placeWords(entry.resource, titleOf)}`
      .toLowerCase()
      .includes(q.trim().toLowerCase())
  )
  return (
    <RecordPage
      parent={parent}
      title={role.name}
      facts={[role.description, `Applies to: ${LEVEL[role.level] ?? role.level}`]}
      actions={
        <Button
          label="Assign role"
          variant="primary"
          size="sm"
          onClick={() => setAssigning(true)}
          data-assign-role=""
        />
      }
    >
      <PageSection title="What it allows">
        <div className={css.areas}>
          {byArea(role.scopes).map((group) => (
            <div key={group.area}>
              <h3>{group.area}</h3>
              <ul>
                {group.scopes.map((scope) => (
                  <li key={scope}>{scopeWords(scope)}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </PageSection>
      <PageSection
        title="Holders"
        note={mine.length === 0 ? undefined : count(mine.length, 'assignment')}
      >
        {mine.length === 0 ? (
          <EmptyState compact title="Nobody has this role" />
        ) : (
          <>
            {mine.length > 8 ? (
              <div className={css.tools}>
                <div className={css.find}>
                  <TextInput
                    type="search"
                    label="Search holder or form"
                    isLabelHidden
                    placeholder="Search holder or form"
                    size="sm"
                    startIcon="search"
                    hasClear
                    value={q}
                    onChange={(text) => change({ q: text })}
                  />
                </div>
              </div>
            ) : null}
            {rows.length === 0 ? (
              <NoResult what="holders" onClear={() => change({ q: null })} />
            ) : (
              <HeldTable
                label={`Holders of ${role.name}`}
                rows={rows}
                without="role"
                last={administrators(held)}
              />
            )}
          </>
        )}
      </PageSection>
      {assigning ? (
        <AssignRole
          roles={roles.data}
          directory={directory}
          role={role.key}
          onClose={() => setAssigning(false)}
        />
      ) : null}
    </RecordPage>
  )
}
