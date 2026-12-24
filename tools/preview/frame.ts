// The browser edition: what the interface finds in place of the browser's own
// globals. The build binds `fetch`, `WebSocket`, `location`, `history` and the
// others below to this module (tools/preview/build.mjs), so the interface runs
// as it is, in an iframe that has no server, no address of its own and perhaps
// no storage. A call goes through a port to the server in the worker
// (bridge.ts), and a move of the page changes a URL that lives in memory.

import type { FromDevice, ToDevice } from './bridge.js'
import { ORIGIN } from './origin.js'

/** What the page tells a device that starts; the port comes with it. */
export type Start = {
  readonly type: 'start'
  readonly url: string
  /** How far the clock of the demo is ahead, in milliseconds. */
  readonly ahead: number
  /** The person to become before the interface starts. */
  readonly principal?: string
}

/** What a device tells the page. */
export type FromFrame =
  | { readonly type: 'hello' }
  | { readonly type: 'url'; readonly url: string }
  /** Start this device again at an address, as a load of a document does. */
  | { readonly type: 'load'; readonly url: string }
  | { readonly type: 'person'; readonly id: string }
  | { readonly type: 'signed-out'; readonly returnTo: string }
  /** Somebody else changed what this device shows. */
  | { readonly type: 'changed' }
  /** A finger moved across this device: the visitor wants the screen on that side. */
  | { readonly type: 'swipe'; readonly to: 'left' | 'right' }
  | { readonly type: 'file'; readonly name: string; readonly bytes: ArrayBuffer }

const page = window
const tell = (message: FromFrame): void => page.parent.postMessage(message, '*')

let port: MessagePort | undefined
let url = new URL('/', ORIGIN)
let ahead = 0
let next = 0

type Pending = {
  readonly resolve: (response: Response) => void
  readonly reject: (error: Error) => void
}
const pending = new Map<number, Pending>()
const sockets = new Map<number, PortSocket>()
const post = (message: FromDevice): void => port?.postMessage(message)

/** Start this device: its port, its address and its clock. */
export function connect(start: Start, to: MessagePort): void {
  port = to
  url = new URL(start.url, ORIGIN)
  ahead = start.ahead
  to.onmessage = (event: MessageEvent<ToDevice>) => receive(event.data)
}

function receive(message: ToDevice): void {
  if (message.type === 'response') {
    const held = pending.get(message.id)
    pending.delete(message.id)
    const empty = message.status === 204 || message.status === 304
    held?.resolve(
      new Response(empty ? null : message.body, {
        status: message.status,
        headers: message.headers.map(([name, value]) => [name, value] as [string, string]),
      })
    )
  } else if (message.type === 'failed') {
    pending.get(message.id)?.reject(new TypeError(message.error))
    pending.delete(message.id)
  } else if (message.type === 'opened') sockets.get(message.id)?.opened()
  else if (message.type === 'closed') sockets.get(message.id)?.closed(message.code)
  else sockets.get(message.id)?.received(message.data)
}

async function send(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request =
    input instanceof page.Request
      ? new page.Request(input, init)
      : new page.Request(new URL(String(input), url), init)
  const target = new URL(request.url)
  const body = /^(GET|HEAD)$/.test(request.method) ? undefined : await request.arrayBuffer()
  next += 1
  const id = next
  const response = await new Promise<Response>((resolve, reject) => {
    pending.set(id, { resolve, reject })
    init?.signal?.addEventListener('abort', () => {
      if (pending.delete(id)) reject(new DOMException('The request was aborted', 'AbortError'))
    })
    post({
      type: 'fetch',
      id,
      url: target.pathname + target.search,
      method: request.method,
      headers: [...request.headers],
      ...(body === undefined ? {} : { body }),
    })
  })
  // The page shows who a device is, also when the interface changes it.
  if (response.ok && /^\/api\/v1\/(session|auth\/demo)$/.test(target.pathname)) {
    const session = await response.clone().json()
    const id = session?.principal?.id
    if (typeof id === 'string') tell({ type: 'person', id })
  }
  return response
}

/** The WebSocket of the realtime channel. */
class PortSocket extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  readonly id: number
  readyState = 0
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null

  constructor() {
    super()
    next += 1
    this.id = next
    sockets.set(this.id, this)
    post({ type: 'open', id: this.id })
  }

  send(data: string): void {
    if (this.readyState === 1) post({ type: 'send', id: this.id, data })
  }

  close(): void {
    if (this.readyState > 1) return
    post({ type: 'close', id: this.id })
    this.closed(1000)
  }

  opened(): void {
    this.readyState = 1
    this.#emit('open', {})
  }

  received(data: string): void {
    if (data.includes('"type":"changed"')) tell({ type: 'changed' })
    this.#emit('message', { data })
  }

  closed(code: number): void {
    if (this.readyState === 3) return
    this.readyState = 3
    sockets.delete(this.id)
    this.#emit('close', { code })
  }

  #emit(type: 'open' | 'message' | 'close', fields: object): void {
    const event = Object.assign(new Event(type), fields)
    this[`on${type}`]?.(event as Event & { data: unknown })
    this.dispatchEvent(event)
  }
}

/** Load the document of a URL: the sign-in is the page's, a file is shown, the rest starts again. */
function load(href: string | URL): void {
  const to = new URL(href, url)
  if (to.pathname === '/api/v1/auth/login') {
    tell({ type: 'signed-out', returnTo: to.searchParams.get('returnTo') ?? '/' })
  } else if (to.pathname.startsWith('/api/')) void openFile(to)
  else {
    for (const socket of [...sockets.values()]) socket.close()
    tell({ type: 'load', url: to.href })
  }
}

async function openFile(file: URL): Promise<void> {
  const response = await send(file)
  const named = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')
  tell({ type: 'file', name: named?.[1] ?? 'file', bytes: await response.arrayBuffer() })
}

/** The address of the device, with the parts of `Location` that a page reads. */
const address = {
  assign: load,
  replace: load,
  reload: () => load(url),
  toString: () => url.href,
}
for (const part of ['origin', 'protocol', 'host', 'hostname', 'pathname', 'search', 'hash']) {
  Object.defineProperty(address, part, { get: () => url[part as 'href'] })
}
Object.defineProperty(address, 'href', { get: () => url.href, set: load })

const back: URL[] = []
const travels = {
  get length(): number {
    return back.length + 1
  },
  state: null as unknown,
  scrollRestoration: 'auto',
  pushState(state: unknown, _title: string, to?: string | URL | null): void {
    back.push(url)
    travels.replaceState(state, '', to)
  },
  replaceState(state: unknown, _title: string, to?: string | URL | null): void {
    if (to !== undefined && to !== null) url = new URL(to, url)
    travels.state = state
    tell({ type: 'url', url: url.href })
  },
  back(): void {
    const to = back.pop()
    if (to === undefined) return
    url = to
    travels.state = null
    tell({ type: 'url', url: url.href })
    page.dispatchEvent(new PopStateEvent('popstate', { state: null }))
  },
  go(): void {
    travels.back()
  },
  forward(): void {},
}

/** A tab's storage in memory: a sandboxed page may refuse its own. */
function memoryStorage() {
  const held = new Map<string, string>()
  return {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, String(value)),
    removeItem: (key: string) => void held.delete(key),
    clear: () => held.clear(),
  }
}

const RealDate = globalThis.Date

/** The clock of the demo, the same as the server's (worker.ts). */
class DemoDate extends RealDate {
  constructor(...parts: unknown[]) {
    if (parts.length === 0) super(RealDate.now() + ahead)
    // @ts-expect-error: every other form of the constructor goes through as it is.
    else super(...parts)
  }
  static override now(): number {
    return RealDate.now() + ahead
  }
}

/** Follow the links that the interface leaves to the browser. */
export function followLinks(): void {
  page.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null
    const href = link?.getAttribute('href') ?? '#'
    if (event.defaultPrevented || href.startsWith('#')) return
    const to = new URL(href, url)
    if (to.origin !== ORIGIN) return
    event.preventDefault()
    load(to)
  })
  page.addEventListener('pagehide', () => {
    for (const socket of [...sockets.values()]) socket.close()
  })
}

/** How far a finger goes across a device before that means the other screen. */
const SWIPE_PX = 56

/**
 * Tell the page of a finger that moves across this device. A phone does not
 * pass a sideways pan of a frame on to the page around it, so frame.css leaves
 * those to this function. A part that scrolls sideways, such as the board,
 * keeps its own.
 */
export function followSwipes(): void {
  let from: Touch | undefined
  const scrolls = (target: EventTarget | null): boolean => {
    for (let at = target instanceof Element ? target : null; at; at = at.parentElement) {
      if (at.matches('input[type="range"], canvas, [draggable="true"]')) return true
      if (at.scrollWidth <= at.clientWidth || at === document.documentElement) continue
      if (/auto|scroll/.test(getComputedStyle(at).overflowX)) return true
    }
    return false
  }
  page.addEventListener(
    'touchstart',
    (event) => {
      from = event.touches.length === 1 && !scrolls(event.target) ? event.touches[0] : undefined
    },
    { passive: true }
  )
  page.addEventListener(
    'touchend',
    (event) => {
      if (from === undefined || event.changedTouches.length === 0) return
      const across = event.changedTouches[0].clientX - from.clientX
      const down = event.changedTouches[0].clientY - from.clientY
      from = undefined
      if (Math.abs(across) < SWIPE_PX || Math.abs(across) < 2 * Math.abs(down)) return
      if (getSelection()?.isCollapsed === false) return
      tell({ type: 'swipe', to: across < 0 ? 'right' : 'left' })
    },
    { passive: true }
  )
}

const device = { onLine: true, language: page.navigator.language, userAgent: 'CoForms preview' }
const nothing = undefined

export {
  address as location,
  DemoDate as Date,
  device as navigator,
  // The socket is always there, so the one-way fallback of RT-1 never opens,
  // and without IndexedDB the interface sends every edit at once (RT-3).
  nothing as EventSource,
  nothing as indexedDB,
  PortSocket as WebSocket,
  send as fetch,
  travels as history,
}
export const sessionStorage = memoryStorage()
export const localStorage = memoryStorage()
