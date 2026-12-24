// The command menu (Cmd or Ctrl K): the pages of the navigation, the forms that
// a person can start, the requests by number or text, and the people. Every
// group is a read that the server cut to the reader (I8).

import { CommandPalette, CommandPaletteInput } from '@astryxdesign/core/CommandPalette'
import { Icon } from '@astryxdesign/core/Icon'
import type { SearchableItem, SearchSource } from '@astryxdesign/core/Typeahead'
import { type ComponentType, type ReactNode, type SVGProps, useMemo } from 'react'
import { search as searchAll } from '../../client/client.js'
import { readForms } from '../data/requests.js'
import { to } from '../lib/addresses.js'
import { navigate } from '../lib/router.js'
import { humanize } from '../lib/words.js'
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

const FOUND: Readonly<Record<string, string>> = {
  waiting: 'Waiting',
  'in-progress': 'In review',
  done: 'Completed',
}
const foundStatus = (state: string, result: string | undefined): string =>
  humanize(result ?? FOUND[state] ?? state)

export function CommandMenu(props: {
  readonly open: boolean
  readonly onClose: () => void
  readonly groups: readonly NavGroup[]
}): ReactNode {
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
      // The server searches and cuts every group to what the reader may see (I8).
      search: async (query) => {
        const text = query.trim()
        const own = pages.filter((page) => has(page.words, text))
        if (text === '') return own
        const found = await searchAll(text).catch(() => undefined)
        if (found === undefined) return [...own, ...(await forms(text))]
        return [
          ...found.requests.map((row) => ({
            id: `request:${row.id}`,
            label: `${row.number}  ${row.subject}`,
            auxiliaryData: {
              group: 'Requests',
              href: to.request(row.id),
              note: `${row.requester.displayName}, ${foundStatus(row.state, row.result)}`,
              icon: RequestsIcon,
            },
          })),
          ...own,
          ...found.forms
            .filter((form) => form.mayStart)
            .map((form) => ({
              id: `form:${form.slug}`,
              label: form.title,
              auxiliaryData: {
                group: 'New request from a form',
                href: to.newRequest(form.slug),
                icon: FormIcon,
              },
            })),
          ...found.people.map((person) => ({
            id: `person:${person.id}`,
            label: person.displayName,
            auxiliaryData: {
              group: 'People',
              href: to.people(person.id),
              icon: PeopleIcon,
              ...(person.email === undefined ? {} : { note: person.email }),
            },
          })),
          ...(found.requests.length === 0
            ? []
            : [
                {
                  id: 'all',
                  label: `Show all requests for “${text}”`,
                  auxiliaryData: {
                    group: 'Requests',
                    href: `${to.requests()}?q=${encodeURIComponent(text)}`,
                    icon: RequestsIcon,
                  },
                },
              ]),
        ]
      },
    }
  }, [groups])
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
