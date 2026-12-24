// ADR 0025: the address of the page. Every screen has a URL of its own, a move
// between them never loads the document, and the browser's own keys (Back,
// open in a new tab, copy the address) work, because every link is an anchor.

import {
  type AnchorHTMLAttributes,
  type ComponentType,
  createContext,
  type MouseEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useMemo,
  useSyncExternalStore,
} from 'react'

/** The parameters that a path names: `/requests/:id` gives `{ id }`. */
export type Params = Readonly<Record<string, string>>

/** What every screen receives. */
export interface ScreenProps {
  readonly params: Params
}

/** One address and the screen it shows. The screen is a file of its own, loaded when it is needed. */
export interface Route {
  readonly path: string
  readonly load: () => Promise<{ readonly default: ComponentType<ScreenProps> }>
  /** Parameters that move inside the screen: it stays, with what it holds, when they change. */
  readonly stays?: readonly string[]
}

const listeners = new Set<() => void>()
const announce = (): void => {
  for (const listener of [...listeners]) listener()
}
const subscribe = (listener: () => void): (() => void) => {
  if (listeners.size === 0) window.addEventListener('popstate', announce)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener('popstate', announce)
  }
}
/** Hear every change of the address, for what lives longer than a screen. */
export const onMove = (listener: () => void): (() => void) => subscribe(listener)
const here = (): string => window.location.pathname + window.location.search

/** Go to a page. An address that the server answers itself loads as a document. */
export function navigate(href: string, options: { readonly replace?: boolean } = {}): void {
  const url = new URL(href, window.location.href)
  if (url.origin !== window.location.origin || !isScreen(url.pathname)) {
    window.location.assign(url)
    return
  }
  const to = url.pathname + url.search + url.hash
  if (options.replace === true) window.history.replaceState(null, '', to)
  else window.history.pushState(null, '', to)
  announce()
}

/** What the server answers itself. Every other address is a screen (server/static.ts). */
const SERVED = /^\/(?:api|app|client|classic|assets|healthz|readyz|version|sw\.js)(?:\/|$)/
export const isScreen = (path: string): boolean => !SERVED.test(path)

/** The path that shows now. */
export function usePath(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname)
}

/** The query of the address, and a way to change it that keeps what it does not name. */
export function useSearch(): readonly [
  URLSearchParams,
  (
    change: Readonly<Record<string, string | null | undefined>>,
    options?: { readonly push?: boolean }
  ) => void,
] {
  const search = useSyncExternalStore(subscribe, () => window.location.search)
  const params = useMemo(() => new URLSearchParams(search), [search])
  const change = useCallback(
    (
      next: Readonly<Record<string, string | null | undefined>>,
      options: { readonly push?: boolean } = {}
    ) => {
      const query = new URLSearchParams(window.location.search)
      for (const [name, value] of Object.entries(next)) {
        if (value === null || value === undefined || value === '') query.delete(name)
        else query.set(name, value)
      }
      const text = query.size === 0 ? '' : `?${query}`
      const to = window.location.pathname + text
      if (to === here()) return
      navigate(to, { replace: options.push !== true })
    },
    []
  )
  return [params, change]
}

/** Match a path to a pattern, or undefined. */
export function match(pattern: string, path: string): Params | undefined {
  const wanted = pattern.split('/').filter(Boolean)
  const given = path.split('/').filter(Boolean)
  if (wanted.length !== given.length) return undefined
  const params: Record<string, string> = {}
  for (const [index, part] of wanted.entries()) {
    const value = given[index] ?? ''
    if (part.startsWith(':')) {
      try {
        params[part.slice(1)] = decodeURIComponent(value)
      } catch {
        return undefined
      }
    } else if (part !== value) return undefined
  }
  return params
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  readonly ref?: Ref<HTMLAnchorElement>
  readonly children?: ReactNode
}

/**
 * The anchor of every link in the product. Astryx receives it through
 * LinkProvider, so `href` on its Link, Button, Tab or SideNavItem already goes
 * through it; write it by hand only where no component fits.
 */
export function RouterLink({ href = '', onClick, target, ref, ...rest }: LinkProps): ReactNode {
  const follow = (event: MouseEvent<HTMLAnchorElement>): void => {
    onClick?.(event)
    if (event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if ((target ?? '_self') !== '_self' || rest.download !== undefined) return
    if (href === '' || href.startsWith('#')) return
    const url = new URL(href, window.location.href)
    if (url.origin !== window.location.origin || !isScreen(url.pathname)) return
    event.preventDefault()
    navigate(href)
  }
  return <a {...rest} ref={ref} href={href} target={target} onClick={follow} />
}

/** Whether the page is the one behind an open panel, so its shortcuts stay quiet. */
export const ScreenContext = createContext<{ readonly path: string }>({ path: '/' })
