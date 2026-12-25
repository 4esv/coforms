// Search and the command menu (SCREENS.md 3.10): what the page can do now, the
// requests that were open last, the pages, and with text the requests, forms
// and people that the server finds. Every group is a read that the server cut
// to the reader (I8), and what was open last stays in memory only (I11).

import {
  CommandPalette,
  CommandPaletteFooter,
  CommandPaletteInput,
} from '@astryxdesign/core/CommandPalette'
import { Icon } from '@astryxdesign/core/Icon'
import { Kbd } from '@astryxdesign/core/Kbd'
import type { SearchableItem, SearchSource } from '@astryxdesign/core/Typeahead'
import { type ComponentType, type ReactNode, type SVGProps, useMemo, useRef, useState } from 'react'
import { type InstanceView, readInstance, search as searchAll } from '../../client/client.js'
import { readForms } from '../data/requests.js'
import { to } from '../lib/addresses.js'
import { readOnce } from '../lib/query.js'
import { navigate, usePath, useSearch } from '../lib/router.js'
import { useSession } from '../lib/session.js'
import { canRun, runShortcut, type Shortcut, useShortcutList } from '../lib/shortcuts.js'
import { humanize, STATUS, type StatusWords, statusOfView } from '../lib/words.js'
import { Confirm } from '../ui/dialogs.js'
import {
  AgentIcon,
  FormIcon,
  KeyboardIcon,
  PeopleIcon,
  PersonIcon,
  PlusIcon,
  PrintIcon,
  RequestsIcon,
  SettingsIcon,
  SignOutIcon,
  ThemeIcon,
  UndoIcon,
} from '../ui/icons.js'
import { StatusText } from '../ui/status.js'
import { useThemeChoice } from './AccountMenu.js'
import { actionsOf, holds, marked, remember } from './commands.js'
import type { NavGroup } from './nav.js'
import css from './shell.module.css'

interface Found {
  readonly group: string
  readonly run: () => void
  readonly icon: ComponentType<SVGProps<SVGSVGElement>> | 'check' | 'close'
  readonly number?: string
  readonly note?: string
  readonly status?: StatusWords
  readonly keys?: string
}
type Item = SearchableItem<Found> & { readonly words?: string }

const SHOWN = 8
const TOP = { marginBlock: 'min(12vh, 96px) auto' }

const FOUND: Readonly<Record<string, StatusWords>> = {
  draft: STATUS.draft,
  waiting: STATUS.waiting,
  'in-progress': STATUS['in-review'],
  done: STATUS.completed,
  withdrawn: STATUS.withdrawn,
  cancelled: STATUS.cancelled,
}
const foundStatus = (state: string, result: string | undefined): StatusWords =>
  result === undefined
    ? (FOUND[state] ?? { ...STATUS.ended, label: humanize(state) })
    : result === 'rejected'
      ? STATUS.rejected
      : { ...STATUS.ended, label: humanize(result) }

/** The requests that were open in this tab, the newest first. */
let recent: readonly string[] = []

/** The request that shows, on its own page or beside a list. */
function useOpenRequest(): string | undefined {
  const path = usePath()
  const [search] = useSearch()
  const id =
    /^\/requests\/([^/]+)$/.exec(path)?.[1] ?? search.get('request') ?? search.get('open') ?? 'new'
  if (id === 'new') return undefined
  if (recent[0] !== id) recent = remember(recent, id)
  return id
}

export function CommandMenu(props: {
  readonly open: boolean
  readonly onClose: () => void
  readonly onKeys: () => void
  readonly groups: readonly NavGroup[]
}): ReactNode {
  const { groups, onKeys } = props
  const session = useSession()
  const [theme, setTheme] = useThemeChoice()
  const shortcuts = useShortcutList()
  const here = useOpenRequest()
  const [asked, setAsked] = useState('')
  const [failed, setFailed] = useState(false)
  const [deciding, setDeciding] = useState<
    { readonly shortcut: Shortcut; readonly view: InstanceView | undefined } | undefined
  >(undefined)
  const text = useRef('')
  const known = useMemo(() => new Map<string, Found>(), [])
  const { can, signOut } = session

  const source = useMemo<SearchSource<Item>>(() => {
    const go = (href: string) => (): void => navigate(href)
    const pages: readonly Item[] = [
      {
        id: 'new',
        label: 'New request',
        words: 'New request start submit',
        auxiliaryData: { group: 'Go to', run: go(to.newRequest()), icon: PlusIcon, keys: 'n' },
      },
      ...groups.flatMap((group) =>
        group.entries.map((entry) => ({
          id: `page:${entry.href}`,
          label: entry.label,
          words: `${entry.label} ${entry.keywords ?? ''}`,
          auxiliaryData: {
            group: 'Go to',
            run: go(entry.href),
            icon: entry.icon,
            ...(GO_KEYS[entry.href] === undefined ? {} : { keys: GO_KEYS[entry.href] }),
          },
        }))
      ),
      {
        id: 'page:preferences',
        label: 'Preferences',
        words: 'Preferences settings notifications email language',
        auxiliaryData: { group: 'Go to', run: go(to.preferences()), icon: SettingsIcon },
      },
      {
        id: 'page:my-agents',
        label: 'My agents',
        words: 'My agents keys programs automation',
        auxiliaryData: { group: 'Go to', run: go(to.preferences('agents')), icon: AgentIcon },
      },
    ]
    const commands: readonly Item[] = [
      ...(can('flow.build')
        ? [
            {
              id: 'do:form',
              label: 'New form',
              words: 'New form create builder',
              auxiliaryData: { group: 'Actions', run: go(to.newForm()), icon: FormIcon },
            },
          ]
        : []),
      ...(['light', 'dark', 'system'] as const)
        .filter((choice) => choice !== theme)
        .map((choice) => ({
          id: `do:theme:${choice}`,
          label: choice === 'system' ? 'Use the theme of the device' : `Use the ${choice} theme`,
          words: `theme appearance ${choice} mode`,
          auxiliaryData: { group: 'Actions', run: () => setTheme(choice), icon: ThemeIcon },
        })),
      {
        id: 'do:keys',
        label: 'Keyboard shortcuts',
        words: 'Keyboard shortcuts help',
        auxiliaryData: { group: 'Actions', run: onKeys, icon: KeyboardIcon, keys: '?' },
      },
      {
        id: 'do:out',
        label: 'Sign out',
        words: 'Sign out log out leave',
        auxiliaryData: { group: 'Actions', run: () => void signOut(), icon: SignOutIcon },
      },
    ]
    /** What the page can do now; a decision names its request and asks once more. */
    const own = async (): Promise<readonly Item[]> => {
      const actions = actionsOf(shortcuts.filter(canRun))
      if (actions.length === 0) return []
      const view = here === undefined ? undefined : await viewOf(here)
      return actions.map((shortcut) => ({
        id: `here:${shortcut.keys}`,
        label: shortcut.label,
        words: shortcut.label,
        auxiliaryData: {
          group: view === undefined ? 'On this page' : `On this page: ${view.number}`,
          run: () =>
            shortcut.keys === 'a' ? setDeciding({ shortcut, view }) : runShortcut(shortcut),
          icon: ACT_ICONS[shortcut.keys] ?? KeyboardIcon,
          keys: shortcut.keys,
          ...(view === undefined ? {} : { number: view.number }),
        },
      }))
    }
    const lately = async (): Promise<readonly Item[]> => {
      const views = await Promise.all(recent.filter((id) => id !== here).map(viewOf))
      return views
        .filter((view) => view !== undefined)
        .slice(0, 5)
        .map((view) => ({
          id: `request:${view.instanceId}`,
          label: view.subject,
          words: `${view.number} ${view.subject}`,
          auxiliaryData: {
            group: 'Recent',
            run: go(to.request(view.instanceId)),
            icon: RequestsIcon,
            number: view.number,
            status: statusOfView(view),
          },
        }))
    }
    const matching = (items: readonly Item[], query: string): Item[] =>
      items.filter((item) => holds(item.words ?? item.label, query))
    return {
      bootstrap: async () => {
        text.current = ''
        setAsked('')
        setFailed(false)
        return [...(await own()), ...(await lately()), ...pages, ...commands]
      },
      // The server searches and cuts every group to what the reader may see (I8).
      search: async (typed) => {
        const query = typed.trim()
        const only = query.startsWith('>')
        const words = only ? query.slice(1).trim() : query
        const actions = [...matching(await own(), words), ...matching(commands, words)]
        const settle = (items: Item[], reached = true): Item[] => {
          text.current = words
          setAsked(words)
          setFailed(!reached)
          return items
        }
        if (only || words === '') return settle([...actions, ...matching(pages, words)])
        const [found, forms] = await Promise.all([
          searchAll(words).catch(() => undefined),
          readForms().catch(() => []),
        ])
        const begun = new Set(
          forms.filter((form) => form.publishedVersion !== undefined).map((form) => form.slug)
        )
        if (found === undefined) {
          return settle(
            [...actions, ...matching(await lately(), words), ...matching(pages, words)],
            false
          )
        }
        const named = pages.filter((page) => page.label.toLowerCase() === words.toLowerCase())
        return settle([
          // The full name of a page means the page.
          ...named,
          ...found.requests.slice(0, SHOWN).map((row) => ({
            id: `request:${row.id}`,
            label: row.subject,
            auxiliaryData: {
              group: 'Requests',
              run: go(to.request(row.id)),
              icon: RequestsIcon,
              number: row.number,
              note: row.requester.displayName,
              status: foundStatus(row.state, row.result),
            },
          })),
          ...(found.requests.length === 0
            ? []
            : [
                {
                  id: 'all',
                  label: `Show all requests for “${words}”`,
                  auxiliaryData: {
                    group: 'Requests',
                    run: go(to.requests({ q: words })),
                    icon: RequestsIcon,
                  },
                },
              ]),
          ...found.forms.slice(0, SHOWN).map((form) => ({
            id: `form:${form.slug}`,
            label: form.title,
            auxiliaryData: {
              group: 'Forms',
              run: go(
                form.mayStart && begun.has(form.slug)
                  ? to.newRequest(form.slug)
                  : to.form(form.slug)
              ),
              icon: FormIcon,
              note: form.mayStart && begun.has(form.slug) ? 'New request' : 'Open form',
            },
          })),
          ...found.people.slice(0, SHOWN).map((person) => ({
            id: `person:${person.id}`,
            label: person.displayName,
            auxiliaryData: {
              group: 'People',
              run: go(to.people(person.id)),
              icon: PeopleIcon,
              ...(person.email === undefined ? {} : { note: person.email }),
            },
          })),
          ...actions,
          ...matching(pages, words).filter((page) => !named.includes(page)),
        ])
      },
    }
  }, [groups, shortcuts, here, theme, setTheme, onKeys, can, signOut])

  return (
    <>
      <CommandPalette<Item>
        isOpen={props.open}
        onOpenChange={(open) => !open && props.onClose()}
        label="Search and go to"
        // It passes on to the dialog: the field stays where it is while the results change.
        style={TOP}
        searchSource={source}
        input={<CommandPaletteInput placeholder="Search requests, forms and people" />}
        emptySearchText={
          <span className={css.nothing}>
            <strong>{`No results for “${asked}”`}</strong>
            <span>
              {failed
                ? 'Only the pages and the actions were searched.'
                : 'Search looks at request numbers, subjects, requesters, forms and people.'}
            </span>
          </span>
        }
        footer={
          <CommandPaletteFooter>
            <span className={`${css.hint} ${css.keysHint}`}>
              <Kbd keys="up" />
              <Kbd keys="down" /> Move
            </span>
            <span className={`${css.hint} ${css.keysHint}`}>
              <Kbd keys="enter" /> Open
            </span>
            <span className={`${css.hint} ${css.keysHint}`}>
              <Kbd keys=">" /> Actions only
            </span>
            <span className={`${css.hint} ${css.keysHint}`}>
              <Kbd keys="escape" /> Close
            </span>
            {failed ? <span role="status">Search is not available</span> : null}
          </CommandPaletteFooter>
        }
        onValueChange={(id) => {
          const found = known.get(id)
          props.onClose()
          // The menu gives the focus back first, so a dialog that opens next keeps it.
          if (found !== undefined) setTimeout(found.run, 0)
        }}
        renderItem={(item) => {
          const found = item.auxiliaryData
          if (found === undefined) return item.label
          known.set(item.id, found)
          const showsNumber = found.number !== undefined && !item.id.startsWith('here:')
          return (
            <span className={css.hit}>
              <Icon icon={found.icon} size="sm" color="secondary" />
              {showsNumber ? (
                <span className={css.hitNumber}>
                  <Marked label={found.number ?? ''} query={text.current} />
                </span>
              ) : null}
              <span className={`truncate ${css.hitLabel}`}>
                <Marked label={item.label} query={text.current} />
              </span>
              {found.note === undefined ? null : (
                <span className={`truncate ${css.quiet} ${css.hitNote}`}>{found.note}</span>
              )}
              {found.status === undefined ? null : (
                <span className={css.hitStatus}>
                  <StatusText status={found.status} />
                </span>
              )}
              {found.keys === undefined ? null : (
                <span className={css.hint}>
                  {found.keys.split(' ').map((key) => (
                    <Kbd key={key} keys={key} />
                  ))}
                </span>
              )}
            </span>
          )
        }}
      />
      <Confirm
        open={deciding !== undefined}
        title={`${deciding?.shortcut.label ?? ''} ${deciding?.view?.number ?? 'this request'}`}
        description={deciding?.view?.subject ?? ''}
        actionLabel={deciding?.shortcut.label ?? ''}
        destructive={false}
        onAction={() => deciding !== undefined && runShortcut(deciding.shortcut)}
        onClose={() => setDeciding(undefined)}
      />
    </>
  )
}

/** A request that was open is in the cache; one that may not be read any more is left out. */
const viewOf = (id: string): Promise<InstanceView | undefined> =>
  readOnce(['request', id, 'view'], () => readInstance(id)).catch(() => undefined)

const ACT_ICONS: Readonly<Record<string, Found['icon']>> = {
  a: 'check',
  r: UndoIcon,
  x: 'close',
  c: PersonIcon,
  u: UndoIcon,
  p: PrintIcon,
}

const GO_KEYS: Readonly<Record<string, string>> = {
  [to.inbox()]: 'g i',
  [to.requests()]: 'g r',
  [to.forms()]: 'g f',
}

function Marked({ label, query }: { readonly label: string; readonly query: string }): ReactNode {
  return marked(label, query).map((part) =>
    part.hit ? (
      <mark key={part.at} className={css.met}>
        {part.text}
      </mark>
    ) : (
      part.text
    )
  )
}
