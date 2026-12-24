// Issue #106, #224, #260, #290, FM-1, RT-1, RT-2, DX-1, DX-4, I6, I12, A4,
// A9, ADR 0009, ADR 0010, ADR 0012: the app shell. It signs in through the
// server session (or the `?actor=` harness seam), frames every page with the
// navigation, the person and the connection mode, and renders the page that
// the URL names without loading the document again.
//
// The shell decides nothing: it runs no validation, no authorization and no
// routing of a request (A9). It hides a page that the session's grants would
// not open, and the server authorizes every read again (I8).
//
// The clock and the ID sources enter at one place, the mount options, so gui
// mode can inject them. The defaults are Date.now and crypto.randomUUID, and
// the instance id has a source of its own, because it is not the operation id
// (DX-1, #187, I6).

import {
  listUsers,
  loginUrl,
  logout,
  RequestRefused,
  readSession,
  type Session,
  setClient,
} from '../client/client.js'
import { chooseDemoPerson, type DemoPerson, demoOf } from './demo.js'
import { reasonOf } from './format.js'
import * as activity from './pages/activity.js'
import * as builder from './pages/builder.js'
import * as connections from './pages/connections.js'
import * as flows from './pages/flows.js'
import * as home from './pages/home.js'
import * as instance from './pages/instance.js'
import * as newFlow from './pages/newflow.js'
import * as people from './pages/people.js'
import * as start from './pages/start.js'
import * as submissions from './pages/submissions.js'
import {
  type Mode,
  modeLabel,
  openRealtime,
  type Present,
  type Realtime,
  type RealtimeOptions,
  type Scope,
} from './realtime.js'
import { currentUrl, leave, navigate, onNavigate, reload, resolvePage } from './router.js'
import { keepOffline, openSync, type Sync } from './sync.js'
import {
  avatar,
  button,
  empty,
  h,
  type IconName,
  icon,
  linkButton,
  type MenuItem,
  menu,
  type Person,
  toast,
} from './ui.js'

export interface AppOptions {
  /** The element that receives the interface. */
  readonly root: HTMLElement
  readonly baseUrl: string
  /** The principal that the harness acts as (ID-2, ID-4). Empty outside the harness. */
  readonly actor: string
  /** The injected clock (I6); absent means Date.now. */
  readonly clock?: () => number
  /**
   * The time the page compares and labels with (VT-2, S16), read without
   * advancing the injected clock; absent means `clock`. gui mode injects the
   * step's time, so a label never consumes an operation's timestamp (I6).
   */
  readonly now?: () => number
  /** The injected operation ID source (I1, I6); absent means crypto.randomUUID. */
  readonly ids?: () => string
  /** The injected instance ID source (DX-1, #187, I6); absent means crypto.randomUUID. */
  readonly instanceIds?: () => string
}

/** A change of the scope a page watches (RT-1). */
export type Change = { readonly seq: number; readonly eventType: string }

/** What a page needs to render. */
export interface PageContext {
  /** The page's own element; a page that the reader left paints into nothing. */
  readonly host: HTMLElement
  readonly url: URL
  /** Absent in the harness, which names a principal in the URL. */
  readonly session: Session | undefined
  readonly actor: string
  readonly clock: () => number
  readonly now: () => number
  readonly ids: () => string
  readonly instanceIds: () => string
  readonly sync: Sync
  /** Fires when the reader leaves the page. */
  readonly signal: AbortSignal
  /** Name the page in the document title. */
  readonly title: (text: string) => void
  /** Follow one instance or one flow; the connection mode shows in the header (RT-1, RT-2). */
  readonly watch: (
    scope: Scope,
    onChanged?: (change: Change) => void,
    onPresence?: (people: readonly Present[]) => void,
    /** What the builder follows beside the changes (#294): the mode and the pointers. */
    more?: Pick<RealtimeOptions, 'onPointer' | 'onPoll'> & {
      readonly onMode?: (mode: Mode) => void
    }
  ) => Realtime
  /** The people the session may name, by id: demo people, the directory for an administrator. */
  readonly people: () => Promise<readonly Person[]>
  /** Display names by id, joined with the names a read carries (VT-3). */
  readonly names: (
    read?: Readonly<Record<string, string>>
  ) => Promise<Readonly<Record<string, string>>>
  /** Whether a grant of the session holds the scope; the server still authorizes (A9, I8). */
  readonly can: (scope: string, slug?: string) => boolean
}

type Page = { readonly render: (ctx: PageContext) => Promise<void> }

type Section = 'home' | 'forms' | 'submissions' | 'people' | 'activity' | 'connections'

/** The page and the navigation entry that a URL names. */
export function routeOf(url: URL): { readonly page: Page; readonly section: Section } {
  const on = (name: string): boolean => url.searchParams.get(name) === '1'
  if (on('users') || on('groups') || on('teams')) return { page: people, section: 'people' }
  if (on('templates') || on('queue') || on('changes'))
    return { page: activity, section: 'activity' }
  if (on('connections')) return { page: connections, section: 'connections' }
  if (on('submissions')) return { page: submissions, section: 'submissions' }
  if (on('inbox')) return { page: home, section: 'home' }
  if (on('forms')) return { page: flows, section: 'forms' }
  if (on('new')) return { page: newFlow, section: 'forms' }
  if (slugOf(url) === '') return { page: home, section: 'home' }
  if (on('builder')) return { page: builder, section: 'forms' }
  if (url.searchParams.has('instance')) return { page: instance, section: 'submissions' }
  return { page: start, section: 'forms' }
}

/** The flow that a URL names: the release server's `flow`, or the harness's `slug`. */
export function slugOf(url: URL): string {
  return (url.searchParams.get('flow') ?? url.searchParams.get('slug') ?? '').trim()
}

/** The page of one instance, with the other parameters of the harness link kept. */
export function instanceHref(url: URL, slug: string, id: string): string {
  const next = new URL(url.pathname, url)
  next.searchParams.set('flow', slug)
  next.searchParams.set('instance', id)
  const target = resolvePage(next.href, url)
  return `${target.pathname}${target.search}`
}

/** How long the page before stays up while the next one reads. */
const HOLD_MS = 150

/** Mount the interface (FM-1, FM-3, FM-4, A9, ADR 0012). */
export async function mountApp(options: AppOptions): Promise<void> {
  const clock = options.clock ?? (() => Date.now())
  const now = options.now ?? clock
  const ids = options.ids ?? (() => crypto.randomUUID())
  const instanceIds = options.instanceIds ?? (() => crypto.randomUUID())
  const { root } = options
  root.replaceChildren()

  // The harness carries the principal in the URL and has no session. The
  // production page reads the session cookie, and a 401 starts the sign-in
  // with this page as the return target (ADR 0012).
  const signIn = (): void => {
    const url = currentUrl()
    leave(loginUrl(url.pathname + url.search))
  }
  let session: Session | undefined
  setClient({ baseUrl: options.baseUrl, token: '' })
  if (options.actor === '') {
    try {
      session = await readSession()
    } catch (error: unknown) {
      if (error instanceof RequestRefused && error.status === 401) {
        signIn()
        return
      }
      root.replaceChildren(failure(error))
      return
    }
    setClient({ baseUrl: options.baseUrl, token: '', csrfToken: session.csrfToken })
  }
  const actor = session?.principal.id ?? options.actor
  const me: Person = { id: actor, displayName: session?.principal.displayName ?? actor }
  const demo = demoOf(session)

  const can = (scope: string, slug?: string): boolean => {
    if (session === undefined) return true
    const covering = slug === undefined ? undefined : ['org', '*', 'flow:*', `flow:${slug}`]
    return session.grants.some(
      (grant) =>
        grant.scopes.includes(scope) &&
        (covering === undefined ||
          covering.includes(grant.resource) ||
          grant.resource.startsWith(`flow:${slug}/`))
    )
  }

  let directory: Promise<readonly Person[]> | undefined
  const readPeople = (): Promise<readonly Person[]> => {
    if (demo !== undefined) return Promise.resolve(demo.people)
    if (session === undefined || !can('org.grants')) return Promise.resolve([])
    directory ??= listUsers().catch(() => {
      directory = undefined
      return []
    })
    return directory
  }
  const names: PageContext['names'] = async (read) => {
    const known: Record<string, string> = { [me.id]: me.displayName }
    for (const person of await readPeople()) known[person.id] = person.displayName
    return { ...known, ...read }
  }

  const sync = await openSync(actor)
  const signOut = async (): Promise<void> => {
    // The local copy goes first (I11): a shared computer keeps nothing.
    await sync.destroy()
    await logout()
    leave('/')
  }
  const switchTo = async (person: DemoPerson): Promise<void> => {
    await sync.destroy()
    await chooseDemoPerson(person.id)
    // The next person sees the page this one was on.
    const url = currentUrl()
    leave(`${url.pathname}${url.search}`)
  }

  // Issue #260, RT-1, A4: the transport mode is always visible. A page that
  // follows nothing shows only whether the device is online.
  const connection = h('span', {
    class: 'connection',
    dataset: { connection: '', mode: 'none' },
  })
  const showIdle = (): void => {
    connection.dataset.mode = navigator.onLine === false ? 'offline' : 'none'
    connection.replaceChildren(h('span', null, navigator.onLine === false ? 'Offline' : 'Online'))
  }
  showIdle()

  const sections: readonly {
    readonly key: Section
    readonly label: string
    readonly href: string
    readonly icon: IconName
    readonly show: boolean
  }[] = [
    { key: 'home', label: 'Home', href: '/', icon: 'home', show: true },
    { key: 'forms', label: 'Forms', href: '/?forms=1', icon: 'forms', show: true },
    {
      key: 'submissions',
      label: 'Submissions',
      href: '/?submissions=1',
      icon: 'stack',
      show: true,
    },
    {
      key: 'people',
      label: 'People',
      href: can('org.grants') ? '/?users=1' : '/?teams=1',
      icon: 'people',
      show: true,
    },
    {
      key: 'activity',
      label: 'Activity',
      href: '/?changes=1',
      icon: 'activity',
      show: activity.visible(can),
    },
    {
      key: 'connections',
      label: 'Connections',
      href: '/?connections=1',
      icon: 'swap',
      // The harness has no session, and so no grants to show it by.
      show: session !== undefined && can('org.connectors'),
    },
  ]
  const links = new Map<Section, HTMLAnchorElement>()
  const nav = h(
    'nav',
    { class: 'app-nav', aria: { label: 'Pages' } },
    sections
      .filter((section) => section.show)
      .map((section) => {
        const link = h(
          'a',
          { href: section.href, dataset: { nav: section.key } },
          icon(section.icon),
          h('span', null, section.label)
        )
        links.set(section.key, link)
        return link
      })
  )

  // Five entries fill the bar of a phone, so the sixth is in this menu there.
  const setUp: readonly MenuItem[] = links.has('connections')
    ? [
        {
          label: 'Connections',
          icon: 'swap',
          dataset: { menuConnections: '' },
          onSelect: () => navigate('/?connections=1'),
        },
      ]
    : []
  const signOutItem: MenuItem = {
    label: 'Sign out',
    icon: 'out',
    dataset: { logout: '' },
    onSelect: () => void signOut().catch((error: unknown) => toast(reasonOf(error))),
  }
  const account = (): HTMLElement =>
    menu(
      h(
        'button',
        { type: 'button', class: 'account', title: me.displayName },
        avatar(me),
        h('span', { class: 'principal' }, me.displayName)
      ),
      [...setUp, signOutItem]
    )
  // On a demo directory the name is the switch: one control says who acts and
  // changes it (ID-7), and the header says that this is a demo.
  const acting = (people: readonly DemoPerson[]): HTMLElement =>
    menu(
      h(
        'button',
        {
          type: 'button',
          class: 'account',
          title: `You act as ${me.displayName}. Switch person`,
          dataset: { demoSwitch: '' },
        },
        avatar(me),
        h('span', { class: 'principal' }, me.displayName),
        icon('swap')
      ),
      [
        // First, so that the long list of people does not hide it.
        ...setUp,
        ...people.map((person) => ({
          label:
            person.title === undefined
              ? person.displayName
              : `${person.displayName}, ${person.title}`,
          current: person.id === actor,
          dataset: { demoPerson: person.id },
          onSelect: () => {
            if (person.id === actor) return
            void switchTo(person).catch((error: unknown) => toast(reasonOf(error)))
          },
        })),
        signOutItem,
      ]
    )
  const header = h(
    'header',
    { class: `app-header${demo === undefined ? '' : ' app-demo'}` },
    h('a', { class: 'brand', href: '/' }, mark(), h('span', null, 'CoForms')),
    demo === undefined
      ? null
      : h(
          'span',
          { class: 'demo-word', dataset: { demo: '' }, title: 'Nothing here reaches anyone' },
          'Demo'
        ),
    connection,
    session === undefined
      ? h('span', { class: 'principal' }, me.displayName)
      : demo === undefined
        ? account()
        : acting(demo.people)
  )
  const main = h('main', { id: 'content', attributes: { tabindex: '-1' } })
  root.append(h('div', { class: 'app' }, header, nav, main))
  keepOffline()

  // One realtime subscription per page (#260, RT-1, RT-2, I8): the server
  // notifies and the page reads. The same scope keeps its channel across a
  // render, and the newest render's callbacks hear it.
  let live:
    | {
        readonly key: string
        readonly channel: Realtime
        heard: {
          changed?: ((change: Change) => void) | undefined
          presence?: ((people: readonly Present[]) => void) | undefined
          more?: Parameters<PageContext['watch']>[3]
          signal: AbortSignal
        }
      }
    | undefined
  const watchFor =
    (signal: AbortSignal): PageContext['watch'] =>
    (scope, changed, presence, more) => {
      const key = JSON.stringify(scope)
      const heard = { changed, presence, more, signal }
      // A reader who left is not present any more, unless the same scope renders again (A4).
      signal.addEventListener('abort', () => {
        setTimeout(() => {
          if (live?.heard !== heard) return
          live.channel.close()
          live = undefined
          showIdle()
        }, 500)
      })
      if (live?.key === key) {
        live.heard = heard
        return live.channel
      }
      live?.channel.close()
      const heardNow = () =>
        live?.key === key && !live.heard.signal.aborted ? live.heard : undefined
      const channel = openRealtime({
        scope,
        seq: 0,
        onMode: (mode) => {
          if (live !== undefined && live.key !== key) return
          connection.dataset.mode = mode
          connection.replaceChildren(h('span', null, modeLabel(mode)))
          if (mode !== 'offline') void sync.flush()
          heardNow()?.more?.onMode?.(mode)
        },
        onChanged: (change) => {
          if (live?.key === key && !live.heard.signal.aborted) live.heard.changed?.(change)
        },
        onPresence: (list) => {
          if (live?.key === key && !live.heard.signal.aborted) live.heard.presence?.(list)
        },
        onPointer: (pointer) => heardNow()?.more?.onPointer?.(pointer),
        onPoll: () => heardNow()?.more?.onPoll?.(),
        onReload: () => leave(currentUrl().href),
      })
      live = { key, channel, heard }
      return channel
    }
  for (const type of ['online', 'offline']) {
    window.addEventListener(type, () => {
      if (live === undefined) showIdle()
    })
  }

  let leaving: AbortController | undefined
  let shown = ''

  // The inbox of the person who is signed in (VT-1, RT-1, I8): the server says
  // only that something changed. The count stands in the navigation and in the
  // title of the tab, and Home reads itself again.
  let waiting = 0
  let titled = 'CoForms'
  const showTitle = (): void => {
    document.title = waiting === 0 ? titled : `(${waiting}) ${titled}`
  }
  const badge = h('span', { class: 'count', dataset: { navCount: '' } })
  const countAgain = async (): Promise<void> => {
    const next = await home.countNeedsYou().catch(() => undefined)
    if (next === undefined) return
    waiting = next
    badge.textContent = String(next)
    const link = links.get('home')
    if (next === 0) badge.remove()
    else link?.append(badge)
    link?.setAttribute('aria-label', next === 0 ? 'Home' : `Home, ${next} waiting for you`)
    showTitle()
  }
  const followInbox = (): void => {
    void countAgain()
    let soon: ReturnType<typeof setTimeout> | undefined
    openRealtime({
      scope: { person: 'me' },
      seq: 0,
      // Without a channel the inbox is read twice a minute; the log is not.
      pollMs: 30_000,
      readLog: async (_scope, after) => [{ seq: after + 1, type: 'inbox.changed' }],
      onMode: () => undefined,
      onChanged: () => {
        // One action writes several events; the page reads once for all of them.
        clearTimeout(soon)
        soon = setTimeout(() => {
          void countAgain()
          if (routeOf(currentUrl()).page === home) reload()
        }, 250)
      },
    })
  }
  const render = async (url: URL): Promise<void> => {
    leaving?.abort()
    const controller = new AbortController()
    leaving = controller
    const { signal } = controller
    const first = shown === ''
    const again = shown === url.href
    shown = url.href
    // A flush that ends after the reader left still says what became of it.
    sync.handle({
      refused: (_operation, error) => toast(reasonOf(error)),
      flushed: () => toast('Your saved changes reached the server.'),
    })
    const { page, section } = routeOf(url)
    for (const [key, link] of links) {
      if (key === section) link.setAttribute('aria-current', 'page')
      else link.removeAttribute('aria-current')
    }
    const host = h('div', { class: 'page' })
    const ctx: PageContext = {
      host,
      url,
      session,
      actor,
      clock,
      now,
      ids,
      instanceIds,
      sync,
      signal,
      can,
      names,
      people: readPeople,
      watch: watchFor(signal),
      title: (text) => {
        if (signal.aborted) return
        titled = `${text} - CoForms`
        showTitle()
      },
    }
    const place = (): void => {
      if (signal.aborted || host.isConnected) return
      const top = again ? window.scrollY : 0
      main.replaceChildren(host)
      if (!first && !again) main.focus({ preventScroll: true })
      if (!first) window.scrollTo(0, top)
    }
    // The page before stays up for a moment, so a fast read shows no blank.
    const held = setTimeout(
      () => {
        host.classList.add('loading')
        place()
      },
      first ? 0 : HOLD_MS
    )
    try {
      await page.render(ctx)
    } catch (error: unknown) {
      if (error instanceof RequestRefused && error.status === 401 && session !== undefined) {
        signIn()
        return
      }
      ctx.title('Not shown')
      host.replaceChildren(failure(error))
    } finally {
      clearTimeout(held)
      host.classList.remove('loading')
    }
    if (signal.aborted) return
    place()
    host.dataset.pageReady = ''
    if (live !== undefined && live.heard.signal !== signal) {
      live.channel.close()
      live = undefined
      showIdle()
    }
    const part = /^#([a-z-]+)$/.exec(url.hash)?.[1]
    if (part !== undefined) {
      host.querySelector(`#${part}, [data-${part}]`)?.scrollIntoView?.({ block: 'start' })
    }
  }
  onNavigate((url) => void render(url))
  await render(currentUrl())
  // The harness names a principal in the URL and has no session to follow.
  if (session !== undefined) followInbox()
}

/** The mark: three sheets of one set. */
function mark(): HTMLElement {
  return h(
    'span',
    { class: 'mark', aria: { hidden: 'true' } },
    [1, 2, 5].map((index) => h('i', { class: `ply-${index}` }))
  )
}

/** A page that could not render: why, and what to do next (A4). */
function failure(error: unknown): HTMLElement {
  const refused = error instanceof RequestRefused
  // A fetch that reached nobody is a TypeError with one of these words.
  const lost =
    navigator.onLine === false ||
    (error instanceof TypeError && /fetch|network|load failed|offline/i.test(error.message))
  if (!refused && !lost) console.error(error)
  return empty({
    title: refused
      ? error.status === 404
        ? 'There is nothing at this address'
        : 'You cannot open this page'
      : lost
        ? 'The server did not answer'
        : 'This page could not be shown',
    body: lost
      ? 'Your saved drafts stay on this device. Try again when you have a connection.'
      : reasonOf(error),
    action: refused
      ? linkButton({ label: 'Go to Home', href: '/', icon: 'home' })
      : button({ label: 'Try again', kind: 'primary', onClick: () => reload() }),
    dataset: { pageError: refused ? String(error.status) : lost ? 'unreachable' : 'failed' },
  })
}
