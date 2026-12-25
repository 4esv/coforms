// Who may do what with this form: people, groups and teams against abilities.
// A cell posts its change at once and offers to take it back.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { Icon } from '@astryxdesign/core/Icon'
import { Popover } from '@astryxdesign/core/Popover'
import { Switch } from '@astryxdesign/core/Switch'
import { type ReactNode, useMemo, useState } from 'react'
import { stepName } from '../../../../app/builder/edits.js'
import { splitList, targetsOfStep } from '../../../../app/builder/model.js'
import { type Grant, type Role, readFlowGrants } from '../../../../client/client.js'
import { type Directory, grantsOf, outcomeScope, storedOf } from '../../../data/access.js'
import { GRANT, useChange } from '../../../data/people.js'
import { to } from '../../../lib/addresses.js'
import type { Problem } from '../../../lib/errors.js'
import { useQuery } from '../../../lib/query.js'
import { useSession } from '../../../lib/session.js'
import { count } from '../../../lib/words.js'
import { Confirm } from '../../../ui/dialogs.js'
import { LinkIcon, PlusIcon } from '../../../ui/icons.js'
import { InsetTable } from '../../../ui/inset.js'
import { EmptyState, ErrorState, NoAccess, PageSection, TextSkeleton } from '../../../ui/page.js'
import { type DataColumn, pixel, proportional } from '../../../ui/table.js'
import { PrincipalName, useDone } from '../../people/parts.js'
import { useBuilder } from '../state/builder.js'
import { labelOfOutcome } from '../workflow/facts.js'
import { AddAccess } from './AddAccess.js'
import {
  ABILITIES,
  type Ability,
  type AccessRow,
  abilityAt,
  accessRows,
  decisionGrant,
  gapsOf,
  ownGrants,
  type StepWork,
  scopesToTake,
} from './grants.js'
import css from './permissions.module.css'

const payloadOf = (grant: Grant) => ({
  principal: grant.principal,
  resource: grant.resource,
  scopes: [...grant.scopes],
})
const NONE: readonly Grant[] = []

export function AccessTable(props: {
  readonly switcher: ReactNode
  readonly roles: readonly Role[] | undefined
  readonly directory: Directory | undefined
}): ReactNode {
  const { directory, roles } = props
  const builder = useBuilder()
  const { slug, model } = builder
  const { me, can } = useSession()
  const post = useChange()
  const done = useDone()
  const grants = useQuery(builder.may.grant ? ['grants', slug] : null, () => readFlowGrants(slug))
  const [adding, setAdding] = useState(false)
  const [losing, setLosing] = useState<(() => void) | undefined>(undefined)

  // An administrator also sees who has the same on every form.
  const all = useMemo(() => {
    if (grants.data === undefined) return undefined
    const wide = grantsOf(roles ?? []).filter((grant) =>
      ['org', '*', 'flow:*'].includes(grant.resource)
    )
    const known = new Set(grants.data.map((grant) => `${grant.principal} ${grant.resource}`))
    return [
      ...grants.data,
      ...wide.filter((grant) => !known.has(`${grant.principal} ${grant.resource}`)),
    ]
  }, [grants.data, roles])
  const steps = useMemo<readonly StepWork[]>(
    () =>
      model.steps.map((step) => ({
        key: step.key,
        name: stepName(step),
        verb: (outcome) => labelOfOutcome(step, outcome),
        outcomes: splitList(step.outcomes),
        targets: [
          ...targetsOfStep(step),
          ...splitList(step.escalationTargets),
          ...step.parts.flatMap((part) => splitList(part.escalationTargets)),
        ],
      })),
    [model]
  )
  const rows = useMemo(
    () =>
      all === undefined || directory === undefined ? undefined : accessRows(slug, all, directory),
    [all, directory, slug]
  )
  const gaps =
    all === undefined || directory === undefined ? [] : gapsOf(slug, steps, all, directory)

  /** Post grants, say it, and offer the way back. */
  const change = async (
    given: readonly Grant[],
    taken: readonly Grant[],
    words: string
  ): Promise<Problem | undefined> => {
    const send = (more: readonly Grant[], less: readonly Grant[]) =>
      post(
        GRANT,
        ...more.map(payloadOf),
        ...less.map((grant) => ({ ...payloadOf(grant), change: 'revoked' }))
      )
    const problem = await send(given, taken)
    done(problem, words, () => send(taken, given))
    return problem
  }
  const resource = `flow:${slug}`
  const toggle = async (row: AccessRow, ability: Ability, on: boolean): Promise<void> => {
    const { name } = row.principal
    if (on) {
      const scopes = ability.scopes.filter((scope) => !row.own.has(scope))
      await change(
        [{ principal: row.stored[0] ?? storedOf(row.principal), resource, scopes }],
        [],
        `${name}: ${ability.about}`
      )
      return
    }
    const take = scopesToTake(row, ability)
    const run = async (): Promise<void> => {
      await change(
        [],
        ownGrants(slug, row, all ?? NONE)
          .filter((grant) => grant.resource === resource)
          .map((grant) => ({
            ...grant,
            scopes: grant.scopes.filter((scope) => take.includes(scope)),
          }))
          .filter((grant) => grant.scopes.length > 0),
        `${name} can no longer ${ability.about.charAt(0).toLowerCase()}${ability.about.slice(1)}`
      )
    }
    // One's own right to give access is not one that Undo can bring back.
    if (ability.key === 'access' && row.principal.id === me.id && !can('org.grants')) {
      setLosing(() => () => void run())
      return
    }
    await run()
  }
  const removeAll = (row: AccessRow): Promise<Problem | undefined> =>
    change(
      [],
      ownGrants(slug, row, all ?? NONE),
      `${row.principal.name} has no access of their own`
    )

  if (!builder.may.grant) {
    return (
      <div className={css.tab}>
        <div className={css.bar}>{props.switcher}</div>
        <NoAccess reason="Only an owner of the form or an administrator can see and change who has access to it." />
      </div>
    )
  }
  const deciding = steps.filter((step) => step.outcomes.length > 0)
  const columns: readonly DataColumn<AccessRow>[] = [
    {
      key: 'principal',
      label: 'Name',
      width: proportional(1, { minWidth: 230 }),
      cell: (row) => <PrincipalName principal={row.principal} />,
    },
    {
      key: 'decide',
      label: 'Decide',
      width: pixel(200),
      cell: (row) => (
        <span className={css.cell}>
          <Decide row={row} steps={deciding} slug={slug} grants={all ?? NONE} onChange={change} />
        </span>
      ),
    },
    ...ABILITIES.map(
      (ability): DataColumn<AccessRow> => ({
        key: ability.key,
        label: ability.label,
        width: pixel(ability.label.length > 8 ? 108 : 92),
        cell: (row) => <AbilityCell row={row} ability={ability} onToggle={toggle} />,
      })
    ),
    {
      key: 'source',
      label: 'Given',
      width: pixel(116),
      cell: (row) => (
        <span className={css.quiet}>
          {row.stored.length === 0
            ? 'On every form'
            : row.wide.size > 0
              ? 'Here and wider'
              : 'Here'}
        </span>
      ),
    },
    {
      key: 'actions',
      label: '',
      width: pixel(92),
      align: 'end',
      cell: (row) =>
        row.stored.length === 0 || (row.principal.id === me.id && !can('org.grants')) ? null : (
          <Button
            label={`Remove ${row.principal.name}`}
            size="sm"
            variant="ghost"
            clickAction={async () => {
              await removeAll(row)
            }}
            data-revoke=""
          >
            Remove
          </Button>
        ),
    },
  ]
  return (
    <div className={css.tab}>
      <div className={css.bar}>
        {props.switcher}
        <p>A change applies at once, also to the published form.</p>
        <span className={css.end}>
          <Button
            label="Add access"
            size="sm"
            icon={<Icon icon={PlusIcon} size="sm" />}
            onClick={() => setAdding(true)}
            data-add-access=""
          />
        </span>
      </div>
      <div className={css.body}>
        {gaps.length === 0 ? null : (
          <Banner
            status="warning"
            title={
              gaps.length === 1
                ? 'One assignee cannot decide at their step'
                : `${gaps.length} assignees cannot decide at their steps`
            }
            description="Requests stop there until somebody can give an outcome."
            collapsible={{ defaultIsOpen: true }}
          >
            <ul className={css.gaps}>
              {gaps.map((gap) => (
                <li key={`${gap.principal.key} ${gap.step}`}>
                  <PrincipalName principal={gap.principal} />
                  <span className={css.quiet}>{gap.stepName}</span>
                  <Button
                    label={`Let ${gap.principal.name} decide at ${gap.stepName}`}
                    size="sm"
                    clickAction={async () => {
                      await change(
                        [decisionGrant(slug, storedOf(gap.principal), gap.step, gap.outcomes)],
                        [],
                        `${gap.principal.name} can decide at ${gap.stepName}`
                      )
                    }}
                  >
                    Give permission
                  </Button>
                </li>
              ))}
            </ul>
          </Banner>
        )}
        {grants.problem !== undefined && grants.data === undefined ? (
          <ErrorState
            problem={grants.problem}
            what="The access"
            onRetry={() => void grants.reload()}
            compact
          />
        ) : rows === undefined ? (
          <TextSkeleton lines={8} />
        ) : rows.length === 0 ? (
          <EmptyState
            compact
            title="Nobody has access"
            description="Give at least one person, group or team the right to submit requests."
            action={<Button label="Add access" onClick={() => setAdding(true)} />}
          />
        ) : (
          <div className={css.scroll}>
            <InsetTable
              label="Who has access"
              rows={rows}
              rowKey={(row) => row.principal.key}
              columns={columns}
              phone={(row) => ({
                title: <PrincipalName principal={row.principal} />,
                detail: summaryOf(row, deciding.length),
                fact: <EditRow row={row} columns={columns} />,
              })}
            />
          </div>
        )}
        <OpenLink />
      </div>
      {adding ? (
        <AddAccess
          slug={slug}
          steps={deciding}
          directory={directory}
          onClose={() => setAdding(false)}
        />
      ) : null}
      <Confirm
        open={losing !== undefined}
        title="Give up your right to give access"
        description="You cannot take it back yourself. Another owner of the form or an administrator can return it."
        actionLabel="Give up access"
        onAction={() => losing?.()}
        onClose={() => setLosing(undefined)}
      />
    </div>
  )
}

function AbilityCell(props: {
  readonly row: AccessRow
  readonly ability: Ability
  readonly onToggle: (row: AccessRow, ability: Ability, on: boolean) => Promise<void>
}): ReactNode {
  const { row, ability } = props
  const held = abilityAt(row, ability)
  // Who may change every part may change the text as well.
  const within = ability.key === 'text' && (row.own.has('flow.build') || row.wide.has('flow.build'))
  return (
    <span data-ability={ability.key}>
      <CheckboxInput
        label={`${row.principal.name}: ${ability.about}`}
        isLabelHidden
        size="sm"
        value={held !== undefined || within}
        isDisabled={held === 'wide' || within}
        {...(held === 'wide'
          ? { disabledMessage: 'Held on every form. Change it under Roles and access.' }
          : within
            ? { disabledMessage: 'Part of Edit all' }
            : {})}
        changeAction={(on) => props.onToggle(row, ability, on)}
      />
    </span>
  )
}

const decidesAt = (row: AccessRow, step: string, outcome: string): 'here' | 'wide' | undefined =>
  row.decides.get('')?.has(outcome) === true
    ? 'wide'
    : row.decides.get(step)?.has(outcome) === true
      ? 'here'
      : undefined

function Decide(props: {
  readonly row: AccessRow
  readonly steps: readonly StepWork[]
  readonly slug: string
  readonly grants: readonly Grant[]
  readonly onChange: (
    given: readonly Grant[],
    taken: readonly Grant[],
    words: string
  ) => Promise<Problem | undefined>
}): ReactNode {
  const { row, steps, slug, onChange } = props
  const at = steps.filter((step) =>
    step.outcomes.some((outcome) => decidesAt(row, step.key, outcome) !== undefined)
  )
  const words =
    at.length === 0
      ? 'No step'
      : at.length === 1
        ? at[0]?.name
        : at.length === steps.length
          ? 'Every step'
          : count(at.length, 'step')
  const { name } = row.principal
  return (
    <Popover
      label={`Decisions of ${name}`}
      width={300}
      padding={4}
      presentation="adaptive"
      content={
        <div className={css.decide}>
          {steps.length === 0 ? <span>No step has an outcome.</span> : null}
          {steps.map((step) => (
            <fieldset key={step.key}>
              <legend>{step.name}</legend>
              {step.outcomes.map((outcome) => {
                const held = decidesAt(row, step.key, outcome)
                const stored = row.stored[0] ?? storedOf(row.principal)
                return (
                  <CheckboxInput
                    key={outcome}
                    label={step.verb(outcome)}
                    size="sm"
                    value={held !== undefined}
                    isDisabled={held === 'wide'}
                    {...(held === 'wide' ? { disabledMessage: 'Held on every step' } : {})}
                    changeAction={async (on) => {
                      const verb = step.verb(outcome).toLowerCase()
                      const resource = `flow:${slug}/step:${step.key}`
                      const scopes = [outcomeScope(outcome)]
                      await onChange(
                        on ? [{ principal: stored, resource, scopes }] : [],
                        // A team may stand under two names; a removal takes each that holds it.
                        on
                          ? []
                          : props.grants
                              .filter(
                                (grant) =>
                                  grant.resource === resource &&
                                  row.stored.includes(grant.principal) &&
                                  grant.scopes.includes(outcomeScope(outcome))
                              )
                              .map((grant) => ({ ...grant, scopes })),
                        `${name} can ${on ? '' : 'no longer '}${verb} at ${step.name}`
                      )
                    }}
                  />
                )
              })}
            </fieldset>
          ))}
        </div>
      }
    >
      <Button
        label={`Decisions of ${name}: ${words}`}
        size="sm"
        variant="ghost"
        endContent={<Icon icon="chevronDown" size="xsm" />}
        data-decide=""
      >
        {words}
      </Button>
    </Popover>
  )
}

/** The abilities of a row in words, for a phone. */
function summaryOf(row: AccessRow, steps: number): string {
  const words = ABILITIES.filter((ability) => abilityAt(row, ability) !== undefined).map(
    (ability) => ability.label
  )
  const at = [...row.decides.keys()].filter((key) => key !== '').length
  return [
    ...words,
    ...(row.decides.has('') || at === steps
      ? ['Decide']
      : at === 0
        ? []
        : [`Decide at ${count(at, 'step')}`]),
  ].join(', ')
}

/** On a phone a row opens: the same controls under each other. */
function EditRow(props: {
  readonly row: AccessRow
  readonly columns: readonly DataColumn<AccessRow>[]
}): ReactNode {
  const { row, columns } = props
  return (
    <Popover
      label={`Access of ${row.principal.name}`}
      presentation="adaptive"
      padding={4}
      content={
        <div className={css.fields}>
          {columns
            .filter((column) => !['principal', 'source', 'actions'].includes(column.key))
            .map((column) => (
              <div key={column.key}>
                <span>
                  {ABILITIES.find((ability) => ability.key === column.key)?.about ?? column.label}
                </span>
                {column.cell(row)}
              </div>
            ))}
          {columns.find((column) => column.key === 'actions')?.cell(row)}
        </div>
      }
    >
      <Button label={`Change the access of ${row.principal.name}`} size="sm" variant="ghost">
        Change
      </Button>
    </Popover>
  )
}

/** The address of the form, and whether it opens without a sign-in. */
function OpenLink(): ReactNode {
  const builder = useBuilder()
  const done = useDone()
  const { model, slug } = builder
  return (
    <PageSection title="Link to the form">
      <div className={css.link}>
        <span>
          <Button
            label="Copy link"
            size="sm"
            icon={<Icon icon={LinkIcon} size="sm" />}
            onClick={() =>
              void navigator.clipboard
                .writeText(new URL(to.newRequest(slug), window.location.href).href)
                .then(() => done(undefined, 'Link copied'))
            }
            isDisabled={builder.publishedVersion === undefined}
            {...(builder.publishedVersion === undefined
              ? { tooltip: 'The form has a link when it is published' }
              : {})}
          />
        </span>
        <Switch
          label="Anyone with the link can submit, without signing in"
          description="Such a request has no requester, so nobody gets an email about its progress. This applies when you publish."
          value={model.anonymous}
          isDisabled={!builder.may.build}
          onChange={(on: boolean) =>
            builder.edit('flow', (held) => {
              held.anonymous = on
            })
          }
        />
      </div>
    </PageSection>
  )
}
