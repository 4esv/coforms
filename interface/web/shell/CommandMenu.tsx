// The command menu (Cmd or Ctrl K): the pages of the navigation, the forms that
// a person can start, the requests by number or text, and the people. Every
// group is a read that the server cut to the reader (I8).

import { CommandPalette, CommandPaletteInput } from '@astryxdesign/core/CommandPalette'
import { Icon } from '@astryxdesign/core/Icon'
import type { SearchableItem, SearchSource } from '@astryxdesign/core/Typeahead'
import { type ComponentType, type ReactNode, type SVGProps, useMemo } from 'react'
import { findRequests, readForms } from '../data/requests.js'
import { to } from '../lib/addresses.js'
import { navigate } from '../lib/router.js'
import { usePeople, useSession } from '../lib/session.js'
import { humanize, statusOf } from '../lib/words.js'
import { FormIcon, PeopleIcon, PlusIcon, RequestsIcon } from '../ui/icons.js'
import type { NavGroup } from './nav.js'
import css from './shell.module.css'

interface Found {
  readonly group: string
  readonly href: string
  readonly note?: string
  readonly icon: ComponentType<SVGProps<SVGSVGElement>>
}
type Item = SearchableItem<Found>

const has = (text: string, query: string): boolean =>
  query
    .toLowerCase()
    .split(/\s+/)
    .every((part) => text.toLowerCase().includes(part))

export function CommandMenu(props: {
  readonly open: boolean
  readonly onClose: () => void
  readonly groups: readonly NavGroup[]
}): ReactNode {
  const session = useSession()
  const { people } = usePeople()
  const { groups } = props
  const source = useMemo<SearchSource<Item>>(() => {
    const pages: readonly (Item & { readonly words: string })[] = [
      {
        id: 'new',
        label: 'New request',
        words: 'New request start submit',
        auxiliaryData: { group: 'Go to', href: to.newRequest(), icon: PlusIcon },
      },
      ...groups.flatMap((group) =>
        group.entries.map((entry) => ({
          id: `page:${entry.href}`,
          label: entry.label,
          words: `${entry.label} ${entry.keywords ?? ''}`,
          auxiliaryData: { group: 'Go to', href: entry.href, icon: entry.icon },
        }))
      ),
    ]
    const forms = async (query: string): Promise<Item[]> =>
      (await readForms().catch(() => []))
        .filter((form) => form.publishedVersion !== undefined)
        .map((form) => ({
          id: `form:${form.slug}`,
          label: form.title ?? humanize(form.slug),
          auxiliaryData: {
            group: 'New request from a form',
            href: to.newRequest(form.slug),
            icon: FormIcon,
          },
        }))
        .filter((item) => has(item.label, query))
        .slice(0, 5)
    return {
      bootstrap: async () => [...pages, ...(await forms(''))],
      search: async (query) => {
        const text = query.trim()
        const [rows, starts] = await Promise.all([
          text.length < 2 ? [] : findRequests(text).catch(() => []),
          forms(text),
        ])
        return [
          ...rows.map((row) => ({
            id: `request:${row.id}`,
            label: `${row.number}  ${row.subject ?? row.flowTitle ?? humanize(row.flowSlug)}`,
            auxiliaryData: {
              group: 'Requests',
              href: to.request(row.id),
              note: `${row.starter.displayName}, ${statusOf(row).label}`,
              icon: RequestsIcon,
            },
          })),
          ...pages.filter((page) => has(page.words, text)),
          ...starts,
          ...(session.can('org.grants') ? people : [])
            .filter((person) => has(`${person.displayName} ${person.title ?? ''}`, text))
            .slice(0, 5)
            .map((person) => ({
              id: `person:${person.id}`,
              label: person.displayName,
              auxiliaryData: {
                group: 'People',
                href: to.people(person.id),
                icon: PeopleIcon,
                ...(person.title === undefined ? {} : { note: person.title }),
              },
            })),
        ]
      },
    }
  }, [groups, people, session])
  const known = useMemo(() => new Map<string, string>(), [])
  return (
    <CommandPalette<Item>
      isOpen={props.open}
      onOpenChange={(open) => !open && props.onClose()}
      label="Search and go to"
      searchSource={source}
      input={<CommandPaletteInput placeholder="Search requests, forms and people" />}
      emptySearchText="Nothing found"
      onValueChange={(id) => {
        const href = known.get(id)
        props.onClose()
        if (href !== undefined) navigate(href)
      }}
      renderItem={(item) => {
        const found = item.auxiliaryData
        if (found !== undefined) known.set(item.id, found.href)
        return (
          <span className={css.hit}>
            {found === undefined ? null : <Icon icon={found.icon} size="sm" color="secondary" />}
            <span className="truncate">{item.label}</span>
            {found?.note === undefined ? null : <span className={css.quiet}>{found.note}</span>}
          </span>
        )
      }}
    />
  )
}
