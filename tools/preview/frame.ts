// The browser edition: what the interface finds in place of the browser's own
// globals, in an iframe that has no server, no address of its own and perhaps
// no storage. `install` puts them on the window of the frame. `location` is the
// one that a page cannot replace, so the build binds that name to `address`
// (tools/preview/build.mjs). A call goes through a port to the server in the
// worker (bridge.ts), and a move changes a URL that lives in memory; the page
// around the frame keeps the history, so the Back of the browser works.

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
  /** What the interface kept on this device before. */
  readonly stored: Readonly<Record<string, string>>
  /** What the server of this build answered this person, for a first screen that does not wait for it. */
  readonly recorded?: Recorded
}

/** The answers behind the first screen by address, each the text of a JSON body. */
export type Recorded = Readonly<Record<string, string>>

/** What the page tells a device that runs. */
export type ToFrame =
  /** Show an address of the history again. */
  | { readonly type: 'travel'; readonly url: string }
  /** The other device of this visitor kept something; `null` when it let it go. */
  | { readonly type: 'stored'; readonly key: string; readonly value: string | null }

/** What a device tells the page. */
export type FromFrame =
  | { readonly type: 'hello' }
  /** The first screen shows. */
  | { readonly type: 'shown' }
  | { readonly type: 'url'; readonly url: string; readonly how: 'push' | 'replace' }
  /** Go back or on in the history, which the page keeps. */
  | { readonly type: 'go'; readonly by: number }
  /** Start this device again at an address, as a load of a document does. */
  | { readonly type: 'load'; readonly url: string }
  | { readonly type: 'person'; readonly id: string }
  | { readonly type: 'title'; readonly title: string }
  | { readonly type: 'stored'; readonly key: string; readonly value: string | null }
  | { readonly type: 'file'; readonly name: string; readonly bytes: ArrayBuffer }
  /** The interface asked for what a frame cannot do. */
  | { readonly type: 'refused'; readonly what: 'print' | 'file' }

/** How many messages went to the page. */
let told = 0

/**
 * Tell the page something. The page knows the device by the window that a message
 * comes from. WebKit takes that from the function that is running, and a call in
 * the last place of a function leaves none behind (a proper tail call): a message
 * from a promise then seems to come from the page itself, and nobody hears it. So
 * something follows the call.
 */
export function tell(message: FromFrame): void {
  window.parent.postMessage(message, '*')
  told += 1
  if (told === Number.MAX_SAFE_INTEGER) told = 0
}

const SESSION = '/api/v1/session'

let port: MessagePort | undefined
/** The answers that stand in for the server until it knows this person. */
let recorded: ReadonlyMap<string, string> = new Map()
/** The person is signed in: what is not recorded waits for this. */
let entered: Promise<void> = Promise.resolve()
/** The token of the recorded session, and the one of the live session that takes its place. */
let token: { readonly recorded: string; readonly live?: string } | undefined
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

/** Start this device: its port, its address, its clock and what it kept. */
export function connect(start: Start, to: MessagePort): void {
  port = to
  url = new URL(start.url, ORIGIN)
  ahead = start.ahead
  for (const [key, value] of Object.entries(start.stored)) kept.hold(key, value)
  recorded = new Map(Object.entries(start.recorded ?? {}))
  const session = recorded.get(SESSION)
  if (session !== undefined) token = { recorded: JSON.parse(session).csrfToken }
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

/** Sign this device in as a person; a session that is open gives its token (ADR 0012). */
export function become(principal: string): Promise<void> {
  const enter = async (): Promise<void> => {
    const known = recorded.size === 0 ? await ask(new Request(new URL(SESSION, url))) : undefined
    const before = known?.ok === true ? (await known.json()).csrfToken : undefined
    const answer = await ask(
      new Request(new URL('/api/v1/auth/demo', url), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(before === undefined ? {} : { 'x-csrf-token': before }),
        },
        body: JSON.stringify({ principal }),
      })
    )
    if (recorded.size === 0 || token === undefined || !answer.ok) return
    token = { ...token, live: (await answer.json()).csrfToken }
    recorded = new Map()
  }
  entered = enter()
  // A first screen from the record is there before the server is.
  return recorded.size === 0 ? entered : Promise.resolve()
}

async function send(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request =
    input instanceof Request
      ? new Request(input, init)
      : new Request(new URL(String(input), url), init)
  const { pathname, search } = new URL(request.url)
  const held = request.method === 'GET' ? recorded.get(pathname + search) : undefined
  if (held !== undefined) {
    return new Response(held, { headers: { 'content-type': 'application/json' } })
  }
  // The proof reads these: a first screen should ask for nothing that is not recorded.
  if (recorded.size > 0) performance.mark(`waits ${request.method} ${pathname}${search}`)
  await entered
  return ask(request, init?.signal ?? undefined)
}

/** Ask the server in the worker. */
async function ask(request: Request, signal?: AbortSignal): Promise<Response> {
  const target = new URL(request.url)
  const headers = new Headers(request.headers)
  if (token?.live !== undefined && headers.get('x-csrf-token') === token.recorded) {
    headers.set('x-csrf-token', token.live)
  }
  const body = /^(GET|HEAD)$/.test(request.method) ? undefined : await request.arrayBuffer()
  next += 1
  const id = next
  const response = await new Promise<Response>((resolve, reject) => {
    pending.set(id, { resolve, reject })
    const stop = (): void => {
      if (pending.delete(id)) reject(new DOMException('The request was aborted', 'AbortError'))
    }
    if (signal?.aborted === true) return stop()
    signal?.addEventListener('abort', stop)
    post({
      type: 'fetch',
      id,
      url: target.pathname + target.search,
      method: request.method,
      headers: [...headers],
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
    void entered.then(() => {
      if (sockets.has(this.id)) post({ type: 'open', id: this.id })
    })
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

/** Load the document of a URL: a file is shown by the page, the rest starts again. */
function load(href: string | URL): void {
  const to = new URL(href, url)
  if (to.origin !== ORIGIN) window.open(to, '_blank', 'noopener')
  else if (to.pathname === '/api/v1/auth/login') {
    const returnTo = to.searchParams.get('returnTo') ?? '/'
    load(`/sign-in?${new URLSearchParams({ returnTo })}`)
  } else if (to.pathname.startsWith('/api/')) void openFile(to)
  else {
    for (const socket of [...sockets.values()]) socket.close()
    tell({ type: 'load', url: to.href })
  }
}

async function openFile(file: URL): Promise<void> {
  const response = await send(file).catch(() => undefined)
  if (response?.ok !== true) return tell({ type: 'refused', what: 'file' })
  const header = response.headers.get('content-disposition') ?? ''
  const plain = /filename="([^"]+)"/.exec(header)?.[1]
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1]
  const name = encoded === undefined ? (plain ?? 'file') : decodeURIComponent(encoded)
  tell({ type: 'file', name, bytes: await response.arrayBuffer() })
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

export { address as location }

function move(how: 'push' | 'replace', to?: string | URL | null): void {
  if (to !== undefined && to !== null) url = new URL(to, url)
  tell({ type: 'url', url: url.href, how })
}

/** The history of the device. The page around it holds the entries. */
const travels = {
  length: 1,
  state: null as unknown,
  scrollRestoration: 'auto',
  pushState(state: unknown, _title: string, to?: string | URL | null): void {
    travels.length += 1
    travels.state = state
    move('push', to)
  },
  replaceState(state: unknown, _title: string, to?: string | URL | null): void {
    travels.state = state
    move('replace', to)
  },
  go: (by = 0): void => (by === 0 ? load(url) : tell({ type: 'go', by })),
  back: (): void => tell({ type: 'go', by: -1 }),
  forward: (): void => tell({ type: 'go', by: 1 }),
}

/** The page went to another entry of the history. */
export function travel(to: string): void {
  url = new URL(to, ORIGIN)
  travels.state = null
  window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
}

/** A storage in memory: a sandboxed page may refuse its own. Its keys are properties, as in a browser. */
class Kept {
  readonly #changed: (key: string, value: string | null) => void
  constructor(changed: (key: string, value: string | null) => void = () => {}) {
    this.#changed = changed
  }
  get length(): number {
    return Object.keys(this).length
  }
  key(index: number): string | null {
    return Object.keys(this)[index] ?? null
  }
  getItem(key: string): string | null {
    return Object.hasOwn(this, key) ? (this as unknown as Record<string, string>)[key] : null
  }
  /** Take a value that came from the page. */
  hold(key: string, value: string | null): void {
    if (value === null) Reflect.deleteProperty(this, key)
    else {
      Object.defineProperty(this, key, {
        value,
        configurable: true,
        enumerable: true,
        writable: true,
      })
    }
  }
  setItem(key: string, value: string): void {
    this.hold(key, String(value))
    this.#changed(key, String(value))
  }
  removeItem(key: string): void {
    if (this.getItem(key) === null) return
    this.hold(key, null)
    this.#changed(key, null)
  }
  clear(): void {
    for (const key of Object.keys(this)) this.removeItem(key)
  }
}

/** What the interface keeps on this device, such as the theme; the page saves it with the database. */
const kept = new Kept((key, value) => tell({ type: 'stored', key, value }))

/** The other device kept something: hear it as a second tab does. */
export function hearStored(key: string, value: string | null): void {
  kept.hold(key, value)
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }))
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

/** The files that the interface made for a download, by their address. */
const made = new Map<string, Blob>()

/** A click on a link that saves a file: the page shows the file. */
function follow(link: HTMLAnchorElement): boolean {
  const href = link.getAttribute('href') ?? '#'
  if (href.startsWith('#')) return false
  const blob = made.get(href)
  if (blob !== undefined) {
    const name = link.download === '' ? 'file' : link.download
    void blob.arrayBuffer().then((bytes) => tell({ type: 'file', name, bytes }))
    return true
  }
  if (!URL.canParse(href, url)) return false
  const to = new URL(href, url)
  if (to.origin !== ORIGIN) return false
  load(to)
  return true
}

/** Copy a text. A frame may be refused the clipboard, and the older command then often works. */
async function copy(text: string): Promise<void> {
  try {
    await navigatorClipboard?.writeText(text)
    if (navigatorClipboard !== undefined) return
  } catch {
    // The older command, below.
  }
  const before = document.activeElement
  const area = document.createElement('textarea')
  area.value = text
  area.className = 'copied'
  document.body.append(area)
  area.select()
  const done = document.execCommand('copy')
  area.remove()
  if (before instanceof HTMLElement) before.focus()
  if (!done) throw new DOMException('The page may not write to the clipboard', 'NotAllowedError')
}
let navigatorClipboard: Clipboard | undefined

/** Put the edges of this device in place of the browser's own. */
export function install(): void {
  navigatorClipboard = navigator.clipboard
  const put = (on: object, name: string, value: unknown): void => {
    Object.defineProperty(on, name, { value, configurable: true, writable: true })
  }
  put(window, 'fetch', send)
  put(window, 'WebSocket', PortSocket)
  put(window, 'history', travels)
  put(window, 'localStorage', kept)
  put(window, 'sessionStorage', new Kept())
  put(window, 'Date', DemoDate)
  // The socket is always there, so the one-way fallback of RT-1 never opens,
  // and without IndexedDB the interface sends every edit at once (RT-3).
  put(window, 'EventSource', undefined)
  put(window, 'indexedDB', undefined)
  // The library looks for a frame around it, which a sandbox refuses with an error in the console.
  put(window, 'frameElement', null)
  put(window, 'print', () => tell({ type: 'refused', what: 'print' }))
  const openWindow = window.open.bind(window)
  put(window, 'open', (to?: string | URL, target?: string, features?: string) => {
    if (to !== undefined && new URL(to, url).origin !== ORIGIN)
      return openWindow(to, target, features)
    if (to !== undefined) load(to)
    return null
  })
  // The server in the page is there without a connection, and no worker of a site serves it.
  put(navigator, 'onLine', true)
  put(navigator, 'clipboard', { writeText: copy })
  Reflect.deleteProperty(Navigator.prototype, 'serviceWorker')

  const makeAddress = URL.createObjectURL.bind(URL)
  put(URL, 'createObjectURL', (object: Blob | MediaSource) => {
    const at = makeAddress(object)
    if (object instanceof Blob) made.set(at, object)
    return at
  })
  const revoke = URL.revokeObjectURL.bind(URL)
  put(URL, 'revokeObjectURL', (at: string) => {
    made.delete(at)
    revoke(at)
  })
  const press = HTMLAnchorElement.prototype.click
  put(HTMLAnchorElement.prototype, 'click', function (this: HTMLAnchorElement) {
    // A link that is not in the page has no listener above it.
    if (this.isConnected || !this.hasAttribute('download') || !follow(this)) press.call(this)
  })
  const setAttribute = Element.prototype.setAttribute
  put(Element.prototype, 'setAttribute', function (this: Element, name: string, value: string) {
    // The library puts a style back that it took away. The policy of a page refuses the
    // attribute, and the same words through the style object are allowed.
    if (name === 'style' && this instanceof HTMLElement) this.style.cssText = value
    else setAttribute.call(this, name, value)
  })
  followLinks()
}

/** Follow the links that the interface leaves to the browser. */
function followLinks(): void {
  const hear = (event: MouseEvent): void => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null
    if (event.defaultPrevented || event.button > 1 || !(link instanceof HTMLAnchorElement)) return
    if (follow(link)) event.preventDefault()
  }
  window.addEventListener('click', hear)
  window.addEventListener('auxclick', hear)
  window.addEventListener('pagehide', () => {
    for (const socket of [...sockets.values()]) socket.close()
  })
}
