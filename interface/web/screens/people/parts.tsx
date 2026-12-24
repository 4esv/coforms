// The parts that people, groups, teams and roles share: the page of one of
// them, a principal with its kind, a table inside a page, and the fields that
// choose people.

import { Avatar } from '@astryxdesign/core/Avatar'
import { BreadcrumbItem, Breadcrumbs } from '@astryxdesign/core/Breadcrumbs'
import { Button } from '@astryxdesign/core/Button'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { List, ListItem } from '@astryxdesign/core/List'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { Table, useTableSelection } from '@astryxdesign/core/Table'
import { useToast } from '@astryxdesign/core/Toast'
import { Tokenizer } from '@astryxdesign/core/Tokenizer'
import { createStaticSource, Typeahead } from '@astryxdesign/core/Typeahead'
import { type ReactNode, useMemo } from 'react'
import { type Directory, type Principal, principalOf } from '../../data/access.js'
import { to } from '../../lib/addresses.js'
import type { Problem } from '../../lib/errors.js'
import type { Tone } from '../../lib/words.js'
import { GroupIcon, PeopleIcon } from '../../ui/icons.js'
import { usePageTitle } from '../../ui/page.js'
import { Person } from '../../ui/status.js'
import { type DataColumn, usePhone } from '../../ui/table.js'
import css from './people.module.css'

export interface RecordTab {
  readonly key: string
  readonly label: string
  readonly count?: number | undefined
}

/** The page of one person, group, team or role. On a phone the facts at the side come first. */
export function RecordPage(props: {
  readonly parent: { readonly label: string; readonly href: string }
  readonly title: string
  /** Before the title: the avatar of a person. */
  readonly mark?: ReactNode
  readonly badge?: ReactNode
  readonly facts?: readonly ReactNode[]
  readonly actions?: ReactNode
  readonly tabs?: {
    readonly label: string
    readonly value: string
    readonly items: readonly RecordTab[]
    readonly onChange: (key: string) => void
  }
  readonly banner?: ReactNode
  readonly side?: ReactNode
  readonly sideLabel?: string
  readonly children: ReactNode
}): ReactNode {
  usePageTitle(props.title)
  const phone = usePhone()
  const { tabs } = props
  return (
    <div className={css.record}>
      <header className={css.header} data-tabs={tabs === undefined ? undefined : ''}>
        <div className={css.headLine}>
          <Breadcrumbs variant="supporting">
            <BreadcrumbItem href={props.parent.href}>{props.parent.label}</BreadcrumbItem>
            {phone ? null : <BreadcrumbItem isCurrent>{props.title}</BreadcrumbItem>}
          </Breadcrumbs>
          <span className={css.headEnd}>{props.actions}</span>
        </div>
        <div className={css.titleLine}>
          {props.mark}
          <Heading level={1}>{props.title}</Heading>
          {props.badge}
        </div>
        {props.facts === undefined || props.facts.length === 0 ? null : (
          <p className={css.facts}>
            {props.facts.map((fact, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the facts of a page keep their order
              <span key={index}>{fact}</span>
            ))}
          </p>
        )}
        {tabs === undefined ? null : (
          <div className={css.tabs}>
            <TabList value={tabs.value} onChange={tabs.onChange} aria-label={tabs.label} size="sm">
              {tabs.items.map((tab) => (
                <Tab
                  key={tab.key}
                  value={tab.key}
                  label={tab.label}
                  endContent={
                    tab.count === undefined ? null : (
                      <span className={css.tabCount}>{tab.count.toLocaleString()}</span>
                    )
                  }
                />
              ))}
            </TabList>
          </div>
        )}
      </header>
      {props.banner}
      <div className={css.recordRow}>
        <div className={css.main}>{props.children}</div>
        {phone || props.side === undefined ? null : (
          <aside className={css.side} aria-label={props.sideLabel ?? 'Details'}>
            {props.side}
          </aside>
        )}
      </div>
    </div>
  )
}

/** The avatar beside the title of a person. */
export const BigAvatar = ({ name }: { readonly name: string }): ReactNode => (
  <span aria-hidden="true">
    <Avatar name={name} size={32} tooltip={false} alt="" />
  </span>
)

/** A state in a row that is not the state of a request. */
export function Dot({
  tone,
  children,
}: {
  readonly tone: Tone
  readonly children: ReactNode
}): ReactNode {
  return (
    <span className={css.status}>
      <span aria-hidden="true">
        <StatusDot variant={tone} label="" />
      </span>
      <span className="truncate">{children}</span>
    </span>
  )
}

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

/** A table that stands in a page and grows with it; on a phone a list. */
export function RecordTable<T extends object>(props: {
  readonly label: string
  readonly rows: readonly T[]
  readonly rowKey: (row: T) => string
  readonly columns: readonly DataColumn<T>[]
  readonly phone: (row: T) => {
    readonly title: ReactNode
    readonly detail?: ReactNode
    readonly fact?: ReactNode
    readonly href?: string
  }
  /** Rows can be chosen, those that the reader may change. */
  readonly select?: {
    readonly can: (row: T) => boolean
    readonly label: (row: T) => string
    readonly chosen: ReadonlySet<string>
    readonly onChoose: (next: Set<string>) => void
  }
}): ReactNode {
  const { select, rowKey } = props
  const phone = usePhone()
  const data = useMemo(() => [...props.rows] as (T & Record<string, unknown>)[], [props.rows])
  const free = data.filter((row) => select?.can(row) === true).map(rowKey)
  const chosen = free.filter((key) => select?.chosen.has(key) === true).length
  const selection = useTableSelection<T & Record<string, unknown>>({
    getIsItemSelected: (row) => select?.chosen.has(rowKey(row)) === true,
    getIsItemEnabled: (row) => select?.can(row) === true,
    onSelectItem: ({ item, isSelected }) => {
      const next = new Set(select?.chosen)
      isSelected ? next.add(rowKey(item)) : next.delete(rowKey(item))
      select?.onChoose(next)
    },
    onSelectAll: ({ isAllSelected }) => select?.onChoose(new Set(isAllSelected ? free : [])),
    getIsAllSelected: () => free.length > 0 && chosen === free.length,
    getIsIndeterminate: () => chosen > 0 && chosen < free.length,
    getRowLabel: (row) => select?.label(row) ?? '',
  })
  if (phone) {
    return (
      <List hasDividers density="balanced" aria-label={props.label} className={css.table}>
        {data.map((row) => {
          const { title, detail, fact, href } = props.phone(row)
          return (
            <ListItem
              key={props.rowKey(row)}
              data-row={props.rowKey(row)}
              label={title}
              {...(detail === undefined ? {} : { description: detail })}
              {...(href === undefined ? {} : { href })}
              endContent={fact}
            />
          )
        })}
      </List>
    )
  }
  return (
    <div className={css.table}>
      <Table
        data={data}
        columns={props.columns
          .filter((column) => column.hidden !== true)
          .map((column) => ({
            key: column.key,
            header: column.label,
            width: column.width,
            align: column.align ?? 'start',
            renderCell: (row: T) => column.cell(row),
          }))}
        idKey={props.rowKey}
        density="compact"
        textOverflow="truncate"
        hasHover
        aria-label={props.label}
        plugins={{
          ...(select === undefined ? {} : { selection }),
          row: {
            transformBodyRow: (row, item) => ({
              ...row,
              htmlProps: {
                ...row.htmlProps,
                ...({ 'data-row': props.rowKey(item) } as object),
              },
            }),
          },
        }}
      />
    </div>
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
