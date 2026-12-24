// Whose eyes the product shows through: everybody of the university by what they
// mostly do. The people whose work shows the most stand first in their group.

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
import type { DemoPerson, Part } from '../worker.js'
import { type Pane, switchTo, useHost } from './host.js'
import css from './page.module.css'

const PARTS: readonly (readonly [Part, string])[] = [
  ['requests', 'Requesters'],
  ['approves', 'Approvers'],
  ['administers', 'Administrators'],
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
              description={person.title}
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
        // `menuMaxHeight` limits the box to the height of its list too, and the last row hangs out.
        style={{ maxHeight: 'min(440px, 60dvh)' }}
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
        {PARTS.map(([part, title]) =>
          group(
            title,
            found.filter((person) => person.part === part)
          )
        )}
        {found.length === 0 ? <DropdownMenuItem label="No match" isDisabled /> : null}
      </DropdownMenu>
    </div>
  )
}
