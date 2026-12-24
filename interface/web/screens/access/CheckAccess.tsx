// What can this person do on this form, and why. The server answers it from the
// grants and the published steps (GET /admin/access) and names the grant behind
// each yes. It explains and never permits (A9, I8).

import { Banner } from '@astryxdesign/core/Banner'
import { Icon } from '@astryxdesign/core/Icon'
import { Selector } from '@astryxdesign/core/Selector'
import { type ReactNode, useMemo } from 'react'
import { checkAccess } from '../../../client/client.js'
import { type Answer, answersOf, type Directory, principalOf } from '../../data/access.js'
import { useForms, useUsers } from '../../data/people.js'
import { useQuery } from '../../lib/query.js'
import { useSearch } from '../../lib/router.js'
import { humanize } from '../../lib/words.js'
import { InsetTable } from '../../ui/inset.js'
import { EmptyState, ErrorState, TextSkeleton } from '../../ui/page.js'
import { type DataColumn, pixel, proportional } from '../../ui/table.js'
import { PrincipalField } from '../people/parts.js'
import css from '../people/people.module.css'
import own from './access.module.css'

function Allowed({ answer }: { readonly answer: Answer }): ReactNode {
  return (
    <span className={answer.allowed ? css.yes : css.no} data-allowed={answer.allowed}>
      <Icon icon={answer.allowed ? 'check' : 'close'} size="sm" color="inherit" />
      {answer.allowed ? 'Yes' : 'No'}
    </span>
  )
}

const COLUMNS: readonly DataColumn<Answer>[] = [
  {
    key: 'label',
    label: 'Action',
    width: proportional(1.2, { minWidth: 220 }),
    cell: (row) => row.label,
  },
  { key: 'allowed', label: 'Allowed', width: pixel(112), cell: (row) => <Allowed answer={row} /> },
  {
    key: 'why',
    label: 'Why',
    width: proportional(1.8, { minWidth: 260 }),
    cell: (row) => (
      <span className={css.quiet} title={row.reasons.join('; ')}>
        {row.reasons.join('; ')}
      </span>
    ),
  },
]

export function CheckAccess(props: {
  readonly directory: Directory
  /** The form is given in the builder; else the person who asks chooses it. */
  readonly form?: string
}): ReactNode {
  const { directory } = props
  const [search, change] = useSearch()
  const forms = useForms()
  const users = useUsers()
  const person = search.get('person') ?? undefined
  const slug = props.form ?? search.get('form') ?? undefined
  const check = useQuery(
    person === undefined || slug === undefined ? null : ['grants', 'check', person, slug],
    () => checkAccess(person ?? '', slug ?? '')
  )
  const gone = users.data?.find((user) => user.id === person)?.status === 'disabled'
  const answers = useMemo(
    () => (check.data === undefined ? undefined : answersOf(check.data, directory)),
    [check.data, directory]
  )
  const name = person === undefined ? '' : principalOf(`user:${person}`, directory).name
  return (
    <>
      <div className={css.ask}>
        <PrincipalField
          label="Person"
          people
          directory={directory}
          value={person === undefined ? undefined : principalOf(`user:${person}`, directory)}
          onChange={(next) => change({ person: next?.id ?? null })}
        />
        {props.form === undefined ? (
          <Selector
            label="Form"
            placeholder="Choose a form"
            hasSearch
            value={slug}
            onChange={(next: string) => change({ form: next })}
            options={(forms.data ?? [])
              .filter((entry) => entry.publishedVersion !== undefined)
              .map((entry) => ({ value: entry.slug, label: entry.title ?? humanize(entry.slug) }))}
            data-check-form=""
          />
        ) : null}
      </div>
      {person === undefined || slug === undefined ? (
        <EmptyState
          compact
          title={props.form === undefined ? 'Choose a person and a form' : 'Choose a person'}
          description="You see each action with yes or no, and the role, group or team behind it."
        />
      ) : check.problem !== undefined ? (
        <ErrorState problem={check.problem} what="The access" onRetry={() => void check.reload()} />
      ) : answers === undefined ? (
        <TextSkeleton lines={6} />
      ) : (
        <>
          {gone ? (
            <Banner
              status="warning"
              title={`${name} is deactivated and cannot sign in. This is what they could do.`}
            />
          ) : (
            <p className={own.summary}>
              {`${name} can do ${answers.filter((answer) => answer.allowed).length} of ${answers.length} actions on ${check.data?.flow.title ?? 'this form'}.`}
            </p>
          )}
          <InsetTable
            label={`What ${name} can do`}
            rows={answers}
            rowKey={(row) => row.key}
            columns={COLUMNS}
            phone={(row) => ({
              title: row.label,
              ...(row.reasons.length > 0 ? { detail: row.reasons.join('; ') } : {}),
              fact: <Allowed answer={row} />,
            })}
          />
        </>
      )}
    </>
  )
}
