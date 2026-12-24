// The people of a demo server: the ones whose work shows the product first,
// each with what they do, then everybody in the directory.

import { Avatar } from '@astryxdesign/core/Avatar'
import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { Heading } from '@astryxdesign/core/Heading'
import { pixel, proportional, Table, type TableColumn } from '@astryxdesign/core/Table'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type KeyboardEvent, type ReactNode, useMemo, useRef, useState } from 'react'
import type { SignInPerson } from '../../../client/client.js'
import type { Problem } from '../../lib/errors.js'
import { holds } from '../../shell/commands.js'
import { EmptyState } from '../../ui/page.js'
import { usePhone } from '../../ui/table.js'
import { Standalone } from './Standalone.js'
import css from './sign-in.module.css'

export function PeopleToChoose(props: {
  readonly organization: string
  readonly people: readonly SignInPerson[]
  readonly current: string | undefined
  /** Answers why it did not happen; a sign-in that stands leaves the page. */
  readonly onChoose: (id: string) => Promise<Problem | undefined>
}): ReactNode {
  const { organization, people, current } = props
  const phone = usePhone()
  const root = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string | undefined>(undefined)
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const found = useMemo(
    () =>
      people.filter((person) =>
        holds(`${person.displayName} ${person.title ?? ''} ${person.does ?? ''}`, query.trim())
      ),
    [people, query]
  )
  const main = found.filter((person) => person.does !== undefined)
  const rest = found.filter((person) => person.does === undefined)
  const choose = async (id: string): Promise<void> => {
    if (chosen !== undefined) return
    setChosen(id)
    setProblem(undefined)
    const refused = await props.onChoose(id)
    if (refused !== undefined) {
      setProblem(refused)
      setChosen(undefined)
    }
  }
  /** The arrows go through the people, from the search down. */
  const keys = (event: KeyboardEvent): void => {
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : undefined
    if (by === undefined) return
    const rows = [...(root.current?.querySelectorAll<HTMLElement>('[data-person], input') ?? [])]
    const at = rows.indexOf(document.activeElement as HTMLElement)
    event.preventDefault()
    rows[Math.min(rows.length - 1, Math.max(0, at + by))]?.focus()
  }

  const who = (person: SignInPerson, size: 24 | 32, lines?: ReactNode): ReactNode => (
    <button
      type="button"
      className={css.who}
      data-person={person.id}
      disabled={chosen !== undefined}
      onClick={() => void choose(person.id)}
    >
      <Avatar name={person.displayName} size={size} tooltip={false} alt="" />
      {lines ?? person.displayName}
    </button>
  )
  const state = (person: SignInPerson): ReactNode =>
    chosen === person.id ? (
      <span className={css.quiet}>Signing in</span>
    ) : person.id === current ? (
      <span className={css.quiet}>Signed in now</span>
    ) : (
      <span className={css.go} aria-hidden="true">
        Sign in
      </span>
    )
  const table = (label: string, rows: readonly SignInPerson[], does: boolean): ReactNode => {
    if (phone) {
      return (
        <ul className={css.people} aria-label={label}>
          {rows.map((person) => (
            <li key={person.id}>
              {who(
                person,
                32,
                <span className={css.lines}>
                  <span>{person.displayName}</span>
                  <span>{person.does ?? person.title}</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      )
    }
    const columns: TableColumn<SignInPerson & Record<string, unknown>>[] = [
      {
        key: 'name',
        header: 'Name',
        width: pixel(240),
        renderCell: (person) => who(person, 24),
      },
      {
        key: 'title',
        header: 'Title',
        width: proportional(1),
        renderCell: (person) => person.title ?? '',
      },
      ...(does
        ? [
            {
              key: 'does',
              header: 'What they do in CoForms',
              width: proportional(1),
              renderCell: (person: SignInPerson) => person.does ?? '',
            },
          ]
        : []),
      {
        key: 'go',
        header: '',
        width: pixel(120),
        align: 'end' as const,
        renderCell: (person) => state(person),
      },
    ]
    return (
      <Table
        data={rows as (SignInPerson & Record<string, unknown>)[]}
        columns={columns}
        idKey="id"
        density="compact"
        textOverflow="truncate"
        hasHover
        aria-label={label}
      />
    )
  }

  return (
    <Standalone
      width="wide"
      title="Choose a person"
      organization={organization}
      badge={<Badge variant="neutral" label="Sample data" />}
      description={`Each person sees CoForms as their job needs it. The people${organization === '' ? '' : `, ${organization}`} and the requests are made up. You can change to another person at any time from the account menu.`}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrows move between the buttons inside */}
      <div ref={root} className={css.form} onKeyDown={keys}>
        {problem === undefined ? null : (
          <div role="alert">
            <Banner status="error" title="The sign-in did not work" description={problem.message} />
          </div>
        )}
        <div className={css.find}>
          <TextInput
            type="search"
            label="Search people"
            isLabelHidden
            placeholder="Search by name or title"
            startIcon="search"
            hasClear
            hasAutoFocus={!phone}
            width="100%"
            value={query}
            onChange={setQuery}
            onEnter={() => found.length === 1 && void choose(found[0]?.id ?? '')}
          />
        </div>
        {people.length === 0 ? (
          <EmptyState
            compact
            title="There are no people to choose"
            description="Whoever runs the server can add them. Then load this page again."
          />
        ) : found.length === 0 ? (
          <EmptyState
            compact
            title={`Nobody matches “${query}”`}
            description="The search looks at names, titles and what people do."
          />
        ) : null}
        {main.length === 0 ? null : (
          <section className={css.part} aria-label="Start here">
            <div className={css.partHead}>
              <Heading level={2}>Start here</Heading>
            </div>
            {table('Start here', main, true)}
          </section>
        )}
        {rest.length === 0 ? null : (
          <section className={css.part} aria-label="Everybody else">
            <div className={css.partHead}>
              <Heading level={2}>{main.length === 0 ? 'People' : 'Everybody else'}</Heading>
              <span className="tnum">{rest.length}</span>
            </div>
            {table('Everybody else', rest, false)}
          </section>
        )}
      </div>
    </Standalone>
  )
}
