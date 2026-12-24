// Issue #290, ADR 0009: where the reader is. The only module that reads or
// writes `location` and `history`. The URLs keep the query form that the
// release server and the harness use (`/?flow=x&builder=1`, `/?inbox=1`), and
// a move between them renders a page without loading the document again. The
// browser edition replaces the adapter with one of its own.

/** What the router needs from the document that holds the interface. */
export interface Navigation {
  readonly url: () => URL
  readonly push: (url: URL) => void
  readonly replace: (url: URL) => void
  /** Load another document, as a sign-in does. */
  readonly leave: (href: string) => void
  /** Call back when the reader moved by other means, such as Back. */
  readonly listen: (moved: () => void) => void
}

const browser: Navigation = {
  url: () => new URL(location.href),
  push: (url) => history.pushState(null, '', url),
  replace: (url) => history.replaceState(null, '', url),
  leave: (href) => {
    // An assignment to the same address with a fragment would only scroll.
    if (new URL(href, location.href).href === location.href) location.reload()
    else location.assign(href)
  },
  listen: (moved) => window.addEventListener('popstate', moved),
}

let navigation: Navigation = browser
let started = false
const listeners = new Set<(url: URL) => void>()

/** Replace the browser's own history; call it before the app mounts. */
export function setNavigation(adapter: Navigation): void {
  navigation = adapter
}

/** The URL of the page that shows. */
export function currentUrl(): URL {
  return navigation.url()
}

const PAGES: ReadonlySet<string> = new Set(['/', '/app', '/app/', '/app/index.html'])
/** Where this interface stays until the rebuild is complete (ADR 0025). */
const CLASSIC = '/classic/'

/** Whether a URL is a page of this interface, which renders without a load. */
export function isPage(url: URL, from: URL): boolean {
  return url.origin === from.origin && (PAGES.has(url.pathname) || url.pathname === from.pathname)
}

/**
 * The target of a link seen from a page. The harness names its principal and
 * its API in the URL instead of a session, so a move keeps both.
 */
export function resolvePage(href: string, from: URL): URL {
  const url = new URL(href, from)
  if (!isPage(url, from)) return url
  if (from.pathname === CLASSIC && url.pathname === '/') url.pathname = CLASSIC
  for (const name of ['actor', 'baseUrl']) {
    const held = from.searchParams.get(name)
    if (held !== null && !url.searchParams.has(name)) url.searchParams.set(name, held)
  }
  return url
}

const announce = (): void => {
  const url = currentUrl()
  for (const listener of [...listeners]) listener(url)
}

/** Go to a page. A URL outside the interface loads as a document. */
export function navigate(href: string, options: { readonly replace?: boolean } = {}): void {
  const url = resolvePage(href, currentUrl())
  if (!isPage(url, currentUrl())) {
    navigation.leave(url.href)
    return
  }
  if (options.replace === true) navigation.replace(url)
  else navigation.push(url)
  announce()
}

/**
 * Write the URL of what the page already shows, such as a filter, without a
 * render, so the page keeps its scroll position and its focus (#292).
 */
export function rewrite(href: string): void {
  navigation.replace(resolvePage(href, currentUrl()))
}

/** Load a document outside the interface, such as the sign-in page. */
export function leave(href: string): void {
  navigation.leave(href)
}

/** Render the current page again from the server. */
export function reload(): void {
  announce()
}

/** Follow every move; the returned function stops it. */
export function onNavigate(listener: (url: URL) => void): () => void {
  listeners.add(listener)
  if (!started) {
    started = true
    navigation.listen(announce)
    document.addEventListener('click', followLink)
  }
  return () => listeners.delete(listener)
}

/** Follow a plain click on a link to a page; anything else is the browser's. */
function followLink(event: MouseEvent): void {
  if (event.defaultPrevented || event.button !== 0) return
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null
  if (link === null || link.hasAttribute('download')) return
  const target = link.getAttribute('target')
  if (target !== null && target !== '' && target !== '_self') return
  const href = link.getAttribute('href') ?? ''
  if (href.startsWith('#')) return
  if (!isPage(new URL(href, currentUrl()), currentUrl())) return
  event.preventDefault()
  navigate(href)
}
