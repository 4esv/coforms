// The frame of every screen: the navigation, the bar with the search and the
// notifications, and what the connection does. A screen renders inside it and
// draws nothing of it.

import { AppShell } from '@astryxdesign/core/AppShell'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Kbd } from '@astryxdesign/core/Kbd'
import { MobileNav } from '@astryxdesign/core/MobileNav'
import { SideNav, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav'
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { keepOffline } from '../../app/sync.js'
import { useInboxCount } from '../data/inbox.js'
import { useDraftCount } from '../data/requests.js'
import { to } from '../lib/addresses.js'
import { useNewsOfPage } from '../lib/arrival.js'
import { useOnline } from '../lib/live.js'
import { usePref } from '../lib/prefs.js'
import { match, navigate, RouterLink, usePath, useSearch } from '../lib/router.js'
import { type SessionValue, useSession } from '../lib/session.js'
import { useShortcut } from '../lib/shortcuts.js'
import { readTrail } from '../lib/trail.js'
import { ANYONE, EvaluationBadge } from '../ui/evaluation.js'
import { InboxIcon, PlusIcon, RequestsIcon } from '../ui/icons.js'
import { usePhone } from '../ui/table.js'
import { AccountMenu } from './AccountMenu.js'
import { AwayLine } from './AwayLine.js'
import { CommandMenu } from './CommandMenu.js'
import { Notifications } from './Notifications.js'
import { entryOf, navFor, startsRequest } from './nav.js'
import { ShortcutsDialog } from './ShortcutsDialog.js'
import css from './shell.module.css'

/** Whose installation this is; the product stands there when nobody named it. */
const organizationOf = ({ session }: SessionValue): string => session.organization || 'CoForms'

const OWN_BAR = ['/requests/:id', '/requests/new/:form', '/drafts/:id', '/drafts/:id/review']
const hasOwnBar = (path: string): boolean =>
  path !== to.newRequest() && OWN_BAR.some((pattern) => match(pattern, path) !== undefined)

export function Shell({ children }: { readonly children: ReactNode }): ReactNode {
  const session = useSession()
  const path = usePath()
  const [search] = useSearch()
  const phone = usePhone()
  const online = useOnline()
  const inbox = useInboxCount()
  // The builder needs the width, so there the navigation starts as icons.
  const wide = /^\/forms\/[^/]+\/edit\//.test(path)
  const [collapsed, setCollapsed] = usePref(wide ? 'nav.collapsed.builder' : 'nav.collapsed', wide)
  const [searching, setSearching] = useState(false)
  const [keys, setKeys] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const showKeys = useCallback(() => setKeys(true), [])
  const groups = useMemo(() => navFor(session), [session])
  const drafts = useDraftCount()
  // A request that was opened from the inbox still belongs to it, as its way back says.
  const open = match('/requests/:id', path)?.id
  const from = open === undefined || startsRequest(path) ? undefined : readTrail(open)?.href
  const current = entryOf(from === undefined ? path : (from.split('?')[0] ?? path), groups)
  // The page and the last reads stay on the device, so it opens without a connection (RT-4).
  useEffect(keepOffline, [])

  useShortcut({ keys: 'mod+k', label: 'Search and go to', group: 'Everywhere' }, () =>
    setSearching(true)
  )
  useShortcut({ keys: '?', label: 'Keyboard shortcuts', group: 'Everywhere' }, () => setKeys(true))
  useShortcut({ keys: 'n', label: 'New request', group: 'Everywhere' }, () =>
    navigate(to.newRequest())
  )
  useShortcut({ keys: 'g i', label: 'Go to Inbox', group: 'Everywhere' }, () =>
    navigate(to.inbox())
  )
  useShortcut({ keys: 'g r', label: 'Go to Requests', group: 'Everywhere' }, () =>
    navigate(to.requests())
  )
  useShortcut({ keys: 'g f', label: 'Go to Forms', group: 'Everywhere' }, () =>
    navigate(to.forms())
  )

  const sections = groups.map((group) => (
    <SideNavSection key={group.title} title={group.title}>
      {group.entries.map((entry) => {
        const count =
          entry.count === 'inbox' ? inbox?.total : entry.count === 'drafts' ? drafts : undefined
        return (
          <SideNavItem
            key={entry.href}
            label={entry.label}
            href={entry.href}
            icon={entry.icon}
            isSelected={entry.href === current}
            size="sm"
            onClick={() => setDrawer(false)}
            {...(count === undefined || count === 0
              ? {}
              : {
                  endContent: (
                    <span
                      className={css.count}
                      title={
                        entry.count === 'inbox'
                          ? `${count} assigned to you${inbox?.returned ? `, ${inbox.returned} of them returned` : ''}`
                          : `${count} not submitted`
                      }
                    >
                      {count}
                    </span>
                  ),
                })}
          />
        )
      })}
    </SideNavSection>
  ))
  const create = (
    <Button
      label="New request"
      href={to.newRequest()}
      width="100%"
      icon={<Icon icon={PlusIcon} size="sm" />}
      isIconOnly={collapsed && !phone}
      {...(startsRequest(path) ? { 'aria-current': 'page' as const } : {})}
    />
  )
  const head = (
    <RouterLink
      href={to.inbox()}
      className={css.brand}
      data-collapsed={collapsed && !phone ? '' : undefined}
    >
      <img src="/assets/icon.svg" alt="" width={24} height={24} />
      <span className={css.organization}>{organizationOf(session)}</span>
    </RouterLink>
  )
  return (
    <>
      <PageNews />
      <AppShell
        variant="section"
        contentPadding={0}
        {...(online
          ? {}
          : {
              banner: (
                <Banner
                  status="warning"
                  container="section"
                  title={
                    phone
                      ? 'You are offline. Decisions wait.'
                      : 'You are offline. You see the last copy on this device, and decisions wait for the connection.'
                  }
                />
              ),
            })}
        sideNav={
          <SideNav
            collapsible={{ isCollapsed: collapsed, onCollapsedChange: setCollapsed }}
            resizable={{ defaultWidth: 232, minWidth: 200, maxWidth: 360 }}
            header={head}
            topContent={create}
            footer={<AccountMenu collapsed={collapsed} onKeys={showKeys} />}
          >
            {sections}
          </SideNav>
        }
        // The bar of a phone is the screen's own (TopBar), so the shell adds none.
        mobileNav={{
          hasToggle: false,
          isOpen: drawer,
          onOpenChange: setDrawer,
          content: (
            <MobileNav isOpen={drawer} onOpenChange={setDrawer} header={head} label="Navigation">
              {sections}
              <div className={css.drawerEnd}>
                <AccountMenu collapsed={false} onKeys={showKeys} />
              </div>
            </MobileNav>
          ),
        }}
      >
        <div className={css.main}>
          <TopBar
            onSearch={() => setSearching(true)}
            phone={phone}
            organization={organizationOf(session)}
            evaluation={session.demoPeople !== undefined}
          />
          <AwayLine />
          <div className={css.screen}>{children}</div>
          {/* A request and a form have a bar of their own at the thumb; the header leads back. */}
          {phone && !hasOwnBar(path) && !(path === to.inbox() && search.has('request')) ? (
            <BottomBar
              path={path}
              count={inbox?.total ?? 0}
              onSearch={() => setSearching(true)}
              onMenu={() => setDrawer(true)}
            />
          ) : null}
        </div>
      </AppShell>
      <CommandMenu
        open={searching}
        onClose={() => setSearching(false)}
        onKeys={showKeys}
        groups={groups}
      />
      <ShortcutsDialog open={keys} onClose={() => setKeys(false)} />
    </>
  )
}

/** Says the page that a move led to. It is of the shell, because a live region must be there before its words. */
function PageNews(): ReactNode {
  const title = useNewsOfPage()
  return (
    <span className="sr-only" role="status" data-page-news="">
      {title}
    </span>
  )
}

function TopBar(props: {
  readonly onSearch: () => void
  readonly phone: boolean
  readonly organization: string
  /** The server runs on the demo directory, and every page says so (ID-7). */
  readonly evaluation: boolean
}): ReactNode {
  return (
    <div className={css.bar}>
      {props.phone ? (
        <RouterLink href={to.inbox()} className={css.brand}>
          <img src="/assets/icon.svg" alt="" width={22} height={22} />
          <span className="truncate">{props.organization}</span>
        </RouterLink>
      ) : (
        <button type="button" className={css.searchBox} onClick={props.onSearch} data-search="">
          <Icon icon="search" size="sm" color="secondary" />
          <span className={`truncate ${css.searchWords}`}>Search requests, forms and people</span>
          <Kbd keys="mod+k" />
        </button>
      )}
      <span className={css.barEnd}>
        {props.evaluation ? (
          <span className={css.evaluation} data-evaluation="">
            <span className={`truncate ${css.quiet}`}>{ANYONE}</span>
            <EvaluationBadge />
          </span>
        ) : null}
        <Notifications />
      </span>
    </div>
  )
}

/** What a thumb reaches on a phone: the places of the day, a new request and the search. */
function BottomBar(props: {
  readonly path: string
  readonly count: number
  readonly onSearch: () => void
  readonly onMenu: () => void
}): ReactNode {
  const { path } = props
  const place = startsRequest(path)
    ? 'new'
    : ([to.inbox(), to.requests()].find((href) => path === href || path.startsWith(`${href}/`)) ??
      'more')
  const at = (key: string): 'page' | undefined => (place === key ? 'page' : undefined)
  return (
    <nav className={css.bottom} aria-label="Main">
      <RouterLink href={to.inbox()} aria-current={at(to.inbox())}>
        <Icon icon={InboxIcon} size="md" color="inherit" />
        Inbox
        {props.count === 0 ? null : <span className={css.bottomCount}>{props.count}</span>}
      </RouterLink>
      <RouterLink href={to.requests()} aria-current={at(to.requests())}>
        <Icon icon={RequestsIcon} size="md" color="inherit" />
        Requests
      </RouterLink>
      <RouterLink href={to.newRequest()} aria-current={at('new')}>
        <Icon icon={PlusIcon} size="md" color="inherit" />
        New
      </RouterLink>
      <button type="button" onClick={props.onSearch}>
        <Icon icon="search" size="md" color="inherit" />
        Search
      </button>
      <button type="button" onClick={props.onMenu} aria-current={at('more')}>
        <Icon icon="menu" size="md" color="inherit" />
        More
      </button>
    </nav>
  )
}
