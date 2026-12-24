// The parts that people, groups, teams and roles share: the page of one of
// them, a principal with its kind, and the fields that choose people.

import { Avatar } from '@astryxdesign/core/Avatar'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { useToast } from '@astryxdesign/core/Toast'
import { Tokenizer } from '@astryxdesign/core/Tokenizer'
import { createStaticSource, Typeahead } from '@astryxdesign/core/Typeahead'
import { type ComponentProps, type ReactNode, useMemo } from 'react'
import { type Directory, type Principal, principalOf } from '../../data/access.js'
import { to } from '../../lib/addresses.js'
import type { Problem } from '../../lib/errors.js'
import { type ViewTab, ViewTabs } from '../../ui/filters.js'
import { GroupIcon, PeopleIcon } from '../../ui/icons.js'
import { Page, type PageAct, PageHeader } from '../../ui/page.js'
import { Person } from '../../ui/status.js'
import { usePhone } from '../../ui/table.js'
import css from './people.module.css'

/** The page of one person, group, team or role. On a phone the facts at the side come first. */
export function RecordPage(props: {
  readonly parent: { readonly label: string; readonly href: string }
  readonly title: string
  /** Before the title: the avatar of a person. */
  readonly mark?: ReactNode
  readonly badge?: ReactNode
  readonly facts?: readonly ReactNode[]
  readonly acts?: readonly PageAct[]
  readonly more?: ComponentProps<typeof PageHeader>['more']
  readonly tabs?: {
    readonly label: string
    readonly value: string
    readonly items: readonly ViewTab[]
    readonly onChange: (key: string) => void
  }
  readonly banner?: ReactNode
  readonly side?: ReactNode
  readonly sideLabel?: string
  readonly children: ReactNode
}): ReactNode {
  const phone = usePhone()
  const { title, parent, mark, facts = [], acts = [], more = [], tabs } = props
  return (
    <Page
      body="fill"
      header={
        <PageHeader
          title={title}
          parent={parent}
          mark={mark}
          badge={props.badge}
          facts={facts}
          acts={acts}
          more={more}
          {...(tabs === undefined
            ? {}
            : {
                tabs: (
                  <ViewTabs
                    label={tabs.label}
                    value={tabs.value}
                    onChange={tabs.onChange}
                    views={tabs.items}
                  />
                ),
              })}
        />
      }
    >
      {props.banner}
      <div className={css.recordRow}>
        <div className={css.main}>{props.children}</div>
        {phone || props.side === undefined ? null : (
          <aside className={css.side} aria-label={props.sideLabel ?? 'Details'}>
            {props.side}
          </aside>
        )}
      </div>
    </Page>
  )
}

/** The avatar beside the title of a person. */
export const BigAvatar = ({ name }: { readonly name: string }): ReactNode => (
  <span aria-hidden="true">
    <Avatar name={name} size={32} tooltip={false} alt="" />
  </span>
)

export const hrefOf = (principal: Pick<Principal, 'kind' | 'id'>): string =>
  principal.kind === 'person' ? to.people(principal.id) : to.groups(principal.id)

/** A person, a group or a team, told apart by the mark before the name. */
export function PrincipalName(props: {
  readonly principal: Principal
  /** Where every row is of one kind, the kind is not said. */
  readonly bare?: boolean
}): ReactNode {
  const { principal } = props
  const link = (content: ReactNode): ReactNode =>
    principal.name.startsWith('Unknown ') ? (
      content
    ) : (
      <Link href={hrefOf(principal)} color="inherit">
        {content}
      </Link>
    )
  if (principal.kind === 'person') {
    return link(<Person id={principal.id} name={principal.name} />)
  }
  return (
    <span className={css.who}>
      <span className={css.mark} aria-hidden="true">
        <Icon icon={principal.kind === 'group' ? GroupIcon : PeopleIcon} size="xsm" />
      </span>
      <span className="truncate">{link(principal.name)}</span>
      {props.bare === true ? null : <span className={css.quiet}>{principal.kind}</span>}
    </span>
  )
}

interface Choice {
  readonly id: string
  readonly label: string
  readonly auxiliaryData: { readonly words: string; readonly principal: Principal }
}

const choicesOf = (
  directory: Directory | undefined,
  kinds: ReadonlySet<Principal['kind']>,
  without: ReadonlySet<string>
): Choice[] => {
  if (directory === undefined) return []
  const all = [
    ...directory.people.map((person) => ({
      principal: principalOf(`user:${person.id}`, directory),
      words: person.title ?? '',
    })),
    ...directory.groups.map((group) => ({
      principal: principalOf(`group:${group.id}`, directory),
      words: `Group, ${group.members.length} people`,
    })),
    ...directory.teams.map((team) => ({
      principal: principalOf(`team:${team.name}`, directory),
      words: `Team, ${team.members.length} people`,
    })),
  ]
  return all
    .filter(({ principal }) => kinds.has(principal.kind) && !without.has(principal.key))
    .map(({ principal, words }) => ({
      id: principal.key,
      label: principal.name,
      auxiliaryData: { words, principal },
    }))
}

const ALL_KINDS: ReadonlySet<Principal['kind']> = new Set(['person', 'group', 'team'])
const PEOPLE_ONLY: ReadonlySet<Principal['kind']> = new Set(['person'])
const TEAMS_ONLY: ReadonlySet<Principal['kind']> = new Set(['team'])
const NOBODY: ReadonlySet<string> = new Set()

function useChoices(
  directory: Directory | undefined,
  kinds: ReadonlySet<Principal['kind']>,
  without: ReadonlySet<string>
) {
  return useMemo(() => {
    const items = choicesOf(directory, kinds, without)
    return {
      items,
      source: createStaticSource(items, { keywords: (item) => [item.auxiliaryData.words] }),
    }
  }, [directory, kinds, without])
}

const option = (item: Choice): ReactNode => (
  <span className={css.who}>
    <span className="truncate">{item.label}</span>
    <span className={`${css.quiet} truncate`}>{item.auxiliaryData.words}</span>
  </span>
)

/** Choose one person, group or team by name or title. */
export function PrincipalField(props: {
  readonly label: string
  readonly directory: Directory | undefined
  readonly value: Principal | undefined
  readonly onChange: (principal: Principal | undefined) => void
  readonly people?: boolean
  readonly without?: ReadonlySet<string>
  readonly isRequired?: boolean
  readonly isOptional?: boolean
  readonly description?: string
}): ReactNode {
  const { items, source } = useChoices(
    props.directory,
    props.people === true ? PEOPLE_ONLY : ALL_KINDS,
    props.without ?? NOBODY
  )
  return (
    <Typeahead
      label={props.label}
      placeholder={props.people === true ? 'Name or title' : 'Person, group or team'}
      searchSource={source}
      hasEntriesOnFocus
      isRequired={props.isRequired === true}
      isOptional={props.isOptional === true}
      {...(props.description === undefined ? {} : { description: props.description })}
      value={items.find((item) => item.id === props.value?.key) ?? null}
      onChange={(item: Choice | null) => props.onChange(item?.auxiliaryData.principal)}
      renderItem={option}
      emptySearchText="Nobody has this name"
    />
  )
}

/** Choose several people, or several teams, at once. */
export function PeopleField(props: {
  readonly teams?: boolean
  readonly label: string
  readonly directory: Directory | undefined
  readonly value: readonly Principal[]
  readonly onChange: (people: readonly Principal[]) => void
  readonly without?: ReadonlySet<string>
}): ReactNode {
  const { items, source } = useChoices(
    props.directory,
    props.teams === true ? TEAMS_ONLY : PEOPLE_ONLY,
    props.without ?? NOBODY
  )
  const chosen = new Set(props.value.map((person) => person.key))
  return (
    <Tokenizer
      label={props.label}
      placeholder={props.teams === true ? 'Name of a team' : 'Name or title'}
      searchSource={source}
      hasEntriesOnFocus
      value={items.filter((item) => chosen.has(item.id))}
      onChange={(next: Choice[]) =>
        props.onChange(next.map((item) => item.auxiliaryData.principal))
      }
      renderItem={option}
      emptySearchText={props.teams === true ? 'No team has this name' : 'Nobody has this name'}
    />
  )
}

/** Say what was done, and offer to take it back. A refusal takes the place of it. */
export function useDone(): (
  problem: Problem | undefined,
  done: string,
  undo?: () => Promise<Problem | undefined>
) => void {
  const toast = useToast()
  return (problem, done, undo) => {
    if (problem !== undefined) {
      toast({ type: 'error', body: problem.message })
      return
    }
    const close = toast({
      body: done,
      ...(undo === undefined
        ? {}
        : {
            autoHideDuration: 10_000,
            endContent: (
              <Button
                label="Undo"
                size="sm"
                variant="ghost"
                data-undo=""
                clickAction={async () => {
                  const refused = await undo()
                  close()
                  toast(refused === undefined ? { body: 'Undone' } : { body: refused.message })
                }}
              />
            ),
          }),
    })
  }
}
