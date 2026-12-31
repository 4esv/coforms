// Whose eyes the product shows through: the people of the sign-in page by what they
// do, and then everybody else of the university in the part that they mostly have.

import {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@astryxdesign/core/DropdownMenu'
import { Icon } from '@astryxdesign/core/Icon'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useState } from 'react'
import { Face } from '../../../interface/web/ui/status.js'
import type { DemoPerson, Part } from '../worker.js'
import { type Pane, switchTo, useHost } from './host.js'
import css from './page.module.css'

const PARTS: readonly (readonly [Part, string])[] = [
  ['requests', 'requesters'],
  ['approves', 'approvers'],
  ['administers', 'administrators'],
]

export function PersonMenu({
  pane,
  compact = false,
}: {
  readonly pane: Pane
  /** On a phone: the name alone. */
  readonly compact?: boolean
}): ReactNode {
  const { people } = useHost()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const now = people.find((person) => person.id === pane.person)
  const words = query.trim().toLowerCase()
  const found = people.filter((person) =>
    `${person.displayName} ${person.title ?? ''} ${person.does ?? ''}`.toLowerCase().includes(words)
  )
  // The people of the sign-in page first, and whoever the page shows now when it is another one.
  const main = found.filter((person) => person.does !== undefined || person.id === pane.person)
  const more = found.filter((person) => !main.includes(person))
  const group = (title: string, list: readonly DemoPerson[]): ReactNode =>
    list.length === 0 ? null : (
      <DropdownMenuGroup key={title} title={title}>
        <DropdownMenuRadioGroup
          label={title}
          value={pane.person ?? ''}
          onChange={(id) => id !== pane.person && void switchTo(pane.id, id)}
        >
          {list.map((person) => (
            <DropdownMenuRadioItem
              key={person.id}
              value={person.id}
              label={person.displayName}
              description={person.does ?? person.title}
              data-view-as={person.email}
            />
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
    )
  return (
    <div className={css.menuHost}>
      <DropdownMenu
        placement="below"
        alignment="start"
        menuWidth={340}
        menuMaxHeight={520}
        isMenuOpen={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (next) setQuery('')
        }}
        header={
          <div className={css.menuSearch}>
            <p>Everybody here is invented. Choose a person to see and do their part of the work.</p>
            <TextInput
              type="search"
              label="Find a person"
              isLabelHidden
              placeholder="Find by name or title"
              startIcon="search"
              size="sm"
              width="100%"
              value={query}
              onChange={setQuery}
            />
          </div>
        }
        renderTrigger={(trigger) => (
          <button
            {...(trigger as object)}
            type="button"
            className={css.person}
            aria-label={`View as: ${now?.displayName ?? 'nobody'}`}
            data-person-menu=""
          >
            {compact ? null : <span className={css.quiet}>View as</span>}
            <Face name={now?.displayName ?? ''} size={20} />
            <span className={css.personName}>{now?.displayName}</span>
            {compact || now?.title === undefined ? null : (
              <span className={`${css.quiet} ${css.personTitle}`}>{now.title}</span>
            )}
            <Icon icon="chevronDown" size="xsm" color="secondary" />
          </button>
        )}
      >
        {group('Main people', main)}
        {PARTS.map(([part, title]) =>
          group(
            `More people: ${title}`,
            more.filter((person) => person.part === part)
          )
        )}
        {found.length === 0 ? <DropdownMenuItem label="No match" isDisabled /> : null}
      </DropdownMenu>
    </div>
  )
}
