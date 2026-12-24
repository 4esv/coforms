// Whose eyes the product shows through. The people whose work shows the most
// stand first, with what they do; the rest of the university follows by title.

import { Avatar } from '@astryxdesign/core/Avatar'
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
import type { DemoPerson } from '../worker.js'
import { type Pane, useHost, viewAs } from './host.js'
import css from './page.module.css'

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
  const group = (
    title: string,
    list: readonly DemoPerson[],
    about: (person: DemoPerson) => string | undefined
  ): ReactNode =>
    list.length === 0 ? null : (
      <DropdownMenuGroup title={title}>
        <DropdownMenuRadioGroup
          label={title}
          value={pane.person ?? ''}
          onChange={(id) => id !== pane.person && viewAs(pane.id, id)}
        >
          {list.map((person) => (
            <DropdownMenuRadioItem
              key={person.id}
              value={person.id}
              label={person.displayName}
              description={about(person)}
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
            <Avatar name={now?.displayName ?? ''} size={20} tooltip={false} alt="" />
            <span className={css.personName}>{now?.displayName}</span>
            {compact || now?.title === undefined ? null : (
              <span className={`${css.quiet} ${css.personTitle}`}>{now.title}</span>
            )}
            <Icon icon="chevronDown" size="xsm" color="secondary" />
          </button>
        )}
      >
        {group(
          'Main roles',
          found.filter((person) => person.does !== undefined),
          (person) => person.does
        )}
        {group(
          'Everyone else',
          found.filter((person) => person.does === undefined),
          (person) => person.title
        )}
        {found.length === 0 ? <DropdownMenuItem label="No match" isDisabled /> : null}
      </DropdownMenu>
    </div>
  )
}
