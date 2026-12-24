// What can this person do on this form, and why. It reads the grants that the
// server holds and names the one behind each yes. The server decides again at
// every act, so this explains and never permits (A9, I8).

import { Banner } from '@astryxdesign/core/Banner'
import { Icon } from '@astryxdesign/core/Icon'
import { Selector } from '@astryxdesign/core/Selector'
import { type ReactNode, useMemo } from 'react'
import type { Role } from '../../../client/client.js'
import {
  type Answer,
  answersFor,
  type Directory,
  grantsOf,
  principalOf,
} from '../../data/access.js'
import { useFormSteps, useUsers } from '../../data/people.js'
import { useSearch } from '../../lib/router.js'
import { EmptyState, TextSkeleton } from '../../ui/page.js'
import { type DataColumn, pixel, proportional } from '../../ui/table.js'
import { PrincipalField, RecordTable } from '../people/parts.js'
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
        {row.allowed ? row.reasons.join('; ') : 'Nothing gives this access'}
      </span>
    ),
  },
]

export function CheckAccess(props: {
  readonly roles: readonly Role[]
  readonly directory: Directory
  /** The form is given in the builder; else the person who asks chooses it. */
  readonly form?: string
}): ReactNode {
  const { roles, directory } = props
  const [search, change] = useSearch()
  const forms = useFormSteps()
  const users = useUsers()
  const person = search.get('person') ?? undefined
  const slug = props.form ?? search.get('form') ?? undefined
  const form = forms.data?.find((entry) => entry.slug === slug)
  const grants = useMemo(() => grantsOf(roles), [roles])
  const gone = users.data?.find((user) => user.id === person)?.status === 'disabled'
  const answers =
    person === undefined || slug === undefined
      ? undefined
      : answersFor(person, slug, form?.outcomes ?? [], grants, directory)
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
            options={(forms.data ?? []).map((entry) => ({ value: entry.slug, label: entry.title }))}
            data-check-form=""
          />
        ) : null}
      </div>
      {answers === undefined ? (
        <EmptyState
          compact
          title={props.form === undefined ? 'Choose a person and a form' : 'Choose a person'}
          description="You see each action with yes or no, and the role, group or team behind it."
        />
      ) : forms.data === undefined ? (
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
              {`${name} can do ${answers.filter((answer) => answer.allowed).length} of ${answers.length} actions on ${form?.title ?? 'this form'}. A decision also needs the step to be assigned to them.`}
            </p>
          )}
          <RecordTable
            label={`What ${name} can do`}
            rows={answers}
            rowKey={(row) => row.key}
            columns={COLUMNS}
            phone={(row) => ({
              title: row.label,
              detail: row.allowed ? row.reasons.join('; ') : 'Nothing gives this access',
              fact: <Allowed answer={row} />,
            })}
          />
        </>
      )}
    </>
  )
}
