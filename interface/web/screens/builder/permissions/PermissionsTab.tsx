// Permissions of a form (SCREENS.md 3.7): who may do what with it, what each
// step shows and lets people change, and what one person can do. Access is a
// grant and counts at once; what a step shows is part of the draft and counts
// when it is published. The tab says which is which.

import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import type { ReactNode } from 'react'
import { useDirectory, useRoles } from '../../../data/people.js'
import { useSearch } from '../../../lib/router.js'
import { useSession } from '../../../lib/session.js'
import { TextSkeleton } from '../../../ui/page.js'
import { CheckAccess } from '../../access/CheckAccess.js'
import { useBuilder } from '../state/builder.js'
import { AccessTable } from './AccessTable.js'
import { FieldMatrix } from './FieldMatrix.js'
import css from './permissions.module.css'

export default function PermissionsTab(): ReactNode {
  const builder = useBuilder()
  const { can } = useSession()
  const [search, change] = useSearch()
  const admin = can('org.grants')
  const roles = useRoles(admin)
  const directory = useDirectory()
  const parts = [
    { key: 'people', label: 'People' },
    { key: 'fields', label: 'Fields by step' },
    // The answer needs every grant of the organization, which only an administrator reads (I8).
    ...(admin ? [{ key: 'check', label: 'Check access' }] : []),
  ]
  const wanted = search.get('part')
  const part = parts.find((entry) => entry.key === wanted)?.key ?? 'people'
  const switcher = (
    <SegmentedControl
      label="Parts of the permissions"
      size="sm"
      value={part}
      onChange={(next) => change({ part: next === 'people' ? null : next })}
    >
      {parts.map((entry) => (
        <SegmentedControlItem key={entry.key} value={entry.key} label={entry.label} />
      ))}
    </SegmentedControl>
  )
  if (part === 'fields') return <FieldMatrix switcher={switcher} />
  if (part === 'check') {
    return (
      <div className={css.tab}>
        <div className={css.bar}>{switcher}</div>
        <div className={css.body}>
          {roles.data === undefined || directory === undefined ? (
            <TextSkeleton lines={6} />
          ) : (
            <CheckAccess roles={roles.data} directory={directory} form={builder.slug} />
          )}
        </div>
      </div>
    )
  }
  return <AccessTable switcher={switcher} roles={roles.data} directory={directory} />
}
