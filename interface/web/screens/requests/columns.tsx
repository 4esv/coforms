// The columns of the list of requests (SCREENS.md 3.1).

import { Link } from '@astryxdesign/core/Link'
import type { ReactNode } from 'react'
import type { RequestRow } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { duration, humanize, statusOf } from '../../lib/words.js'
import { Due, None, Person, StatusText, useNow, When } from '../../ui/status.js'
import { type DataColumn, pixel, proportional } from '../../ui/table.js'
import css from './requests.module.css'

const OPEN = new Set(['waiting', 'in-progress'])
export const isOpen = (row: RequestRow): boolean => OPEN.has(row.state)

export const formOf = (row: RequestRow): string => row.flowTitle ?? humanize(row.flowSlug)

/** Who has the open step: the holder, the people who may take it, or nobody. */
export function Assignees({ row }: { readonly row: RequestRow }): ReactNode {
  if (!isOpen(row)) return <None label="Nobody: the request is closed" />
  if (row.holder !== undefined) return <Person id={row.holder.id} name={row.holder.displayName} />
  if (row.unroutable || row.assigneeCount === 0)
    return <span className={css.error}>No assignee</span>
  const first = row.assignees[0]
  if (first === undefined) return <span>{`${row.assigneeCount} people`}</span>
  return (
    <span className={css.several}>
      <Person id={first.id} name={first.displayName} />
      {row.assigneeCount > 1 ? (
        <span className={css.quiet}>{`+${row.assigneeCount - 1}`}</span>
      ) : null}
    </span>
  )
}

/** The step that is open; which of how many stands behind it. */
export function StepOf({ row }: { readonly row: RequestRow }): ReactNode {
  if (row.currentStep === undefined) return <None label="No open step" />
  return (
    <span className="truncate" title={`Step ${row.stepIndex} of ${row.stepCount}`}>
      {humanize(row.currentStep)}
    </span>
  )
}

function WaitingFor({ row }: { readonly row: RequestRow }): ReactNode {
  const now = useNow()
  return isOpen(row) && row.stepSince !== undefined ? (
    <span>{duration(now - row.stepSince)}</span>
  ) : (
    <None />
  )
}

export const COLUMNS: readonly DataColumn<RequestRow>[] = [
  {
    key: 'number',
    label: 'Number',
    width: pixel(96),
    locked: true,
    sort: 'number',
    cell: (row) => (
      <Link href={to.request(row.id)} data-request={row.id}>
        <span className="tnum">{row.number}</span>
      </Link>
    ),
  },
  {
    key: 'subject',
    label: 'Subject',
    width: proportional(1.75, { minWidth: 180 }),
    sort: 'subject',
    cell: (row) => (
      <span className={css.subject}>
        <span className="truncate">
          <Link href={to.request(row.id)} color="inherit">
            {row.subject}
          </Link>
        </span>
        {row.newComments === undefined || row.newComments === 0 ? null : (
          <span className={css.fresh} title={`${row.newComments} new comments`}>
            {row.newComments}
            <span className="sr-only"> new comments</span>
          </span>
        )}
      </span>
    ),
  },
  {
    key: 'form',
    label: 'Form',
    width: proportional(1.1, { minWidth: 120 }),
    sort: 'form',
    cell: formOf,
  },
  {
    key: 'status',
    label: 'Status',
    width: pixel(116),
    cell: (row) => <StatusText status={statusOf(row)} />,
  },
  {
    key: 'step',
    label: 'Step',
    width: proportional(0.9, { minWidth: 100 }),
    sort: 'step',
    cell: (row) => <StepOf row={row} />,
  },
  {
    key: 'assignee',
    label: 'Assigned to',
    width: proportional(1.35, { minWidth: 148 }),
    sort: 'assignee',
    cell: (row) => <Assignees row={row} />,
  },
  {
    key: 'requester',
    label: 'Requester',
    width: proportional(1, { minWidth: 112 }),
    sort: 'requester',
    cell: (row) => <Person bare id={row.starter.id} name={row.starter.displayName} />,
  },
  {
    key: 'submitted',
    label: 'Submitted',
    width: pixel(110),
    sort: 'submitted',
    cell: (row) => <When at={row.submittedAt} />,
  },
  {
    key: 'due',
    label: 'Due',
    width: pixel(144),
    sort: 'due',
    cell: (row) => (isOpen(row) ? <Due at={row.dueAt} /> : <None label="Closed" />),
  },
  {
    key: 'updated',
    label: 'Updated',
    width: pixel(104),
    sort: 'updated',
    hidden: true,
    cell: (row) => <When at={row.updatedAt} />,
  },
  {
    key: 'waiting',
    label: 'Waiting for',
    width: pixel(120),
    sort: 'age',
    hidden: true,
    cell: (row) => <WaitingFor row={row} />,
  },
  {
    key: 'returned',
    label: 'Returned',
    width: pixel(92),
    align: 'end',
    hidden: true,
    cell: (row) => (row.revisions === 0 ? <None label="Not returned" /> : row.revisions),
  },
  {
    key: 'version',
    label: 'Form version',
    width: pixel(112),
    align: 'end',
    hidden: true,
    cell: (row) => `v${row.version}`,
  },
  {
    key: 'completed',
    label: 'Closed',
    width: pixel(104),
    hidden: true,
    cell: (row) => <When at={row.doneAt} />,
  },
]
