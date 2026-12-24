// Who holds which role and where, on the page of a role, a person, a group or
// a team. A role is taken away where it was given: on the principal and the
// place that the grant names, never on the person who has it through a team.

import { Button } from '@astryxdesign/core/Button'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { Link } from '@astryxdesign/core/Link'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type ReactNode, useState } from 'react'
import {
  CUSTOM_ROLE,
  type Held,
  type PersonRole,
  placeOf,
  placeWords,
  scopeWords,
} from '../../data/access.js'
import { GRANT, useChange, useFormSteps, useForms } from '../../data/people.js'
import { to } from '../../lib/addresses.js'
import { useSession } from '../../lib/session.js'
import { humanize } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { InsetTable } from '../../ui/inset.js'
import { type DataColumn, pixel, proportional } from '../../ui/table.js'
import { PrincipalName, useDone } from '../people/parts.js'
import css from '../people/people.module.css'

const keyOf = (entry: Held): string => `${entry.role.key} ${entry.stored} ${entry.resource}`

/** Where a grant counts, with the names that the forms give themselves and their steps. */
export function usePlaceWords(): (resource: string) => string {
  const forms = useForms()
  const steps = useFormSteps()
  return (resource) =>
    placeWords(
      resource,
      (slug) => forms.data?.find((form) => form.slug === slug)?.title ?? humanize(slug),
      (slug, key) =>
        steps.data?.find((form) => form.slug === slug)?.outcomes.find((step) => step.key === key)
          ?.name ?? humanize(key)
    )
}

export function Where(props: {
  readonly resource: string
  readonly more?: readonly string[] | undefined
}): ReactNode {
  const { resource, more = [] } = props
  const whereWords = usePlaceWords()
  const words = whereWords(resource)
  if (more.length > 0) {
    const all = [words, ...more.map((entry) => whereWords(entry))]
    return (
      <span className={css.several} title={all.join('\n')}>
        <span className="truncate">{words}</span>
        <span className={css.quiet}>{`+${more.length}`}</span>
      </span>
    )
  }
  const { slug } = placeOf(resource)
  if (slug === undefined) return words
  return (
    <Link href={to.editForm(slug, 'permissions')} color="inherit">
      <span className={css.cut} title={words}>
        {words}
      </span>
    </Link>
  )
}

const alsoWords = (entry: Held): string => entry.also.map(scopeWords).join(', ')

export function HeldTable(props: {
  readonly label: string
  readonly rows: readonly (Held | PersonRole)[]
  /** What the page is about already, so its column is not there. */
  readonly without: 'principal' | 'role'
  /** The only administrators there are: one must remain. */
  readonly last: ReadonlySet<string>
}): ReactNode {
  const { rows, without, last } = props
  const { can } = useSession()
  const whereWords = usePlaceWords()
  const [removing, setRemoving] = useState<Held | undefined>(undefined)
  const through = (entry: Held | PersonRole) => ('through' in entry ? entry.through : undefined)
  const isLast = (entry: Held): boolean =>
    entry.scopes.includes('org.grants') && last.size === 1 && last.has(entry.principal.key)
  const showsThrough = rows.some((entry) => through(entry) !== undefined)
  const showsAlso = rows.some((entry) => entry.also.length > 0)
  const remove = (entry: Held | PersonRole): ReactNode =>
    !can('org.grants') || through(entry) !== undefined ? null : (
      <Button
        label={`Remove ${entry.role.name} from ${entry.principal.name}`}
        size="sm"
        variant="ghost"
        onClick={() => setRemoving(entry)}
        isDisabled={isLast(entry)}
        {...(isLast(entry) ? { tooltip: 'At least one administrator must remain' } : {})}
        data-remove-role=""
      >
        Remove
      </Button>
    )
  const columns: readonly DataColumn<Held | PersonRole>[] = [
    ...(without === 'principal'
      ? [
          {
            key: 'role',
            label: 'Role',
            width: proportional(1, { minWidth: 130 }),
            cell: (entry: Held) => (
              <Link href={to.role(entry.role.key)} color="inherit">
                {entry.role.key === CUSTOM_ROLE ? 'Extra permission' : entry.role.name}
              </Link>
            ),
          },
        ]
      : [
          {
            key: 'principal',
            label: 'Holder',
            width: proportional(1.3, { minWidth: 200 }),
            cell: (entry: Held) => <PrincipalName principal={entry.principal} />,
          },
        ]),
    {
      key: 'where',
      label: 'Where',
      width: proportional(1.4, { minWidth: 160 }),
      cell: (entry) => (
        <Where resource={entry.resource} more={'more' in entry ? entry.more : undefined} />
      ),
    },
    ...(showsThrough
      ? [
          {
            key: 'through',
            label: 'Given',
            width: proportional(1.4, { minWidth: 200 }),
            cell: (entry: Held | PersonRole) => {
              const from = through(entry)
              return from === undefined ? 'Directly' : <PrincipalName principal={from} />
            },
          },
        ]
      : []),
    ...(showsAlso || rows.some((entry) => entry.role.key === CUSTOM_ROLE)
      ? [
          {
            key: 'also',
            label: rows.some((entry) => entry.role.key === CUSTOM_ROLE) ? 'Allows' : 'Also allows',
            width: proportional(1.8, { minWidth: 180 }),
            cell: (entry: Held) => {
              const words =
                entry.role.key === CUSTOM_ROLE
                  ? entry.scopes.map(scopeWords).join(', ')
                  : alsoWords(entry)
              return words === '' ? null : (
                <span className={css.quiet} title={words}>
                  {words}
                </span>
              )
            },
          },
        ]
      : []),
    {
      key: 'actions',
      label: '',
      width: pixel(96),
      align: 'end',
      cell: remove,
    },
  ]
  return (
    <>
      <InsetTable
        label={props.label}
        rows={rows}
        rowKey={keyOf}
        columns={columns}
        phone={(entry) => {
          const from = through(entry)
          return {
            title:
              without === 'principal' ? (
                entry.role.key === CUSTOM_ROLE ? (
                  'Extra permission'
                ) : (
                  entry.role.name
                )
              ) : (
                <PrincipalName principal={entry.principal} />
              ),
            detail: `${whereWords(entry.resource)}${'more' in entry && entry.more !== undefined ? ` and ${entry.more.length} more` : ''}${from === undefined ? '' : `, through the ${from.kind} ${from.name}`}`,
            fact: remove(entry),
          }
        }}
      />
      {removing === undefined ? null : (
        <RemoveRole entry={removing} onClose={() => setRemoving(undefined)} />
      )}
    </>
  )
}

function RemoveRole(props: { readonly entry: Held; readonly onClose: () => void }): ReactNode {
  const { entry } = props
  const { me } = useSession()
  const whereWords = usePlaceWords()
  const change = useChange()
  const done = useDone()
  const [reason, setReason] = useState('')
  const [all, setAll] = useState(entry.also.length > 0)
  const own = entry.principal.kind === 'person' && entry.principal.id === me.id
  const name = own ? 'you' : entry.principal.name
  const role = entry.role.key === CUSTOM_ROLE ? 'this access' : entry.role.name
  const place = whereWords(entry.resource)
  return (
    <ActionDialog
      open
      title={`Remove ${role} from ${name}?`}
      description={
        own
          ? 'You lose this access at once, and only another administrator can give it back.'
          : entry.principal.kind === 'person'
            ? `Where: ${place}. It ends at once.`
            : `Where: ${place}. It ends at once for everybody in the ${entry.principal.kind}.`
      }
      onClose={props.onClose}
      action={{
        label: 'Remove',
        destructive: true,
        onAction: async () => {
          const payload = {
            principal: entry.stored,
            resource: entry.resource,
            scopes: [...entry.scopes, ...(all ? entry.also : [])],
          }
          const problem = await change(GRANT, {
            ...payload,
            change: 'revoked',
            ...(reason.trim() === '' ? {} : { reason: reason.trim() }),
          })
          if (problem === undefined) {
            done(
              undefined,
              `${role === 'this access' ? 'Access' : role} removed from ${entry.principal.name}`,
              own ? undefined : () => change(GRANT, payload)
            )
          }
          return problem
        },
      }}
    >
      {entry.also.length === 0 ? null : (
        <CheckboxInput
          label="Remove what they hold beside the role as well"
          description={alsoWords(entry)}
          value={all}
          onChange={setAll}
        />
      )}
      <TextArea
        label="Reason"
        isOptional
        rows={2}
        value={reason}
        onChange={setReason}
        description="The audit log keeps it."
      />
    </ActionDialog>
  )
}
