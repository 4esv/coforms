// The browser edition: the state of the page around the devices, and nothing of
// how it looks. It downloads PostgreSQL and the server, starts them in a worker,
// and connects one or two devices to it, each an iframe with a person of its
// own. The worker saves the database (saved.ts); this module tells it what to
// keep beside it, so a reload shows the same people on the same pages.

// @ts-expect-error: the build answers the names and sizes of the files it wrote
import files, { at, build, control, first, fonts, organization, version } from 'virtual:site'
import { useSyncExternalStore } from 'react'
import { type Read, readAs } from '../client.js'
import { download, type SiteFile, type SiteName, settle } from '../download.js'
import type { FromFrame, Recorded, Start, ToFrame } from '../frame.js'
import { openStorage, readRecord } from '../saved.js'
import { TASKS, type TaskName } from '../tasks.js'
import type { DemoPerson, FromWorker, Keeping, ToWorker } from '../worker.js'
import { loading } from './loading.js'

/** What the page loads at the start; the fonts of a PDF come when one is asked for. */
const site = files as Record<Exclude<SiteName, 'fonts' | 'first'>, SiteFile>

/** What the build recorded for a new workspace: its people, its first screen and its last emails. */
type First = {
  readonly people: readonly DemoPerson[]
  /** The person whose first screen is recorded. */
  readonly person: string
  readonly recorded: Recorded
  readonly mails: readonly Pick<Mail, 'at' | 'message'>[]
}
export const ABOUT = { at, version, organization } as {
  readonly at: number
  readonly version: string
  readonly organization: string
}

const DAY = 24 * 3_600_000

export type Mail = Omit<Extract<FromWorker, { type: 'mail' }>, 'type'> & {
  readonly id: string
  readonly unread: boolean
}

export type PaneId = 'main' | 'second'

/** One load of the interface: an iframe. */
export interface Frame {
  readonly key: number
  readonly url: string
  readonly principal?: string
  /** It starts from the record of the build and does not wait for the server. */
  readonly recorded?: Recorded
}

/** One device: a person, an address and the frame that shows them. */
export interface Pane {
  readonly id: PaneId
  readonly person: string | undefined
  readonly url: string
  /** The frame that runs last; one that it follows stays until this one shows something. */
  readonly frames: readonly Frame[]
  readonly shown: boolean
}

export interface ShownFile {
  readonly name: string
  readonly bytes: ArrayBuffer
}

export interface State {
  /** The people are known, so the bar and the first screen show. */
  readonly ready: boolean
  /** The server answers. The first screen of a new workspace shows before that. */
  readonly live: boolean
  readonly people: readonly DemoPerson[]
  readonly panes: readonly Pane[]
  readonly view: 'product' | 'outbox'
  readonly mails: readonly Mail[]
  readonly keeping: Keeping
  readonly ahead: number
  /** The panel with the tasks is open. */
  readonly tasks: boolean
  /** The first visit: the bar says for a moment what the tasks are. */
  readonly hint: boolean
  readonly opened: readonly TaskName[]
  readonly file: ShownFile | undefined
  readonly theme: 'system' | 'light' | 'dark'
  readonly notice: Notice | undefined
  /** The question whether to reset the workspace is open. */
  readonly asking: boolean
}

export interface Notice {
  readonly key: number
  readonly text: string
  readonly at: number
  /** It offers the examples of this build, and stays until the visitor answers it. */
  readonly offer: boolean
}

/** What the page keeps beside the database, for the next visit. */
type Kept = {
  readonly mails: readonly Mail[]
  readonly screens: readonly { readonly person?: string; readonly url: string }[]
  readonly tasks: boolean
  readonly opened: readonly TaskName[]
  readonly stored: Readonly<Record<string, string>>
}

const THEME = 'coforms.pref.theme'

const EMPTY: State = {
  ready: false,
  live: false,
  people: [],
  panes: [],
  view: 'product',
  mails: [],
  keeping: 'saving',
  ahead: 0,
  tasks: false,
  hint: false,
  opened: [],
  file: undefined,
  theme: 'system',
  notice: undefined,
  asking: false,
}

let state = EMPTY
const listeners = new Set<() => void>()
function set(change: Partial<State>): void {
  state = { ...state, ...change }
  for (const listener of [...listeners]) listener()
}
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useHost = (): State => useSyncExternalStore(subscribe, () => state)

let worker: Worker | undefined
let storage: IDBDatabase | undefined
/** What the interface keeps on this device, the same for every person. */
let stored: Record<string, string> = {}
/** A gate: whoever comes early waits for `open`. */
type Gate = { readonly passed: Promise<void>; readonly open: () => void }
function gate(): Gate {
  let open: () => void = () => {}
  const passed = new Promise<void>((resolve) => {
    open = resolve
  })
  return { passed, open }
}
/** The person of the first device is known, so a device may start. */
let known = gate()
/** The server answers. */
let running = gate()
/** The first screen shows, so the rest of the download no longer competes with it. */
let seen = gate()
let nextFrame = 0
let nextNotice = 0

/** What the page said before the worker ran. */
let early: (readonly [message: ToWorker, transfer: Transferable[]])[] = []
function post(message: ToWorker, transfer: Transferable[] = []): void {
  if (worker === undefined) early.push([message, transfer])
  else worker.postMessage(message, transfer)
}

/** Say something that no screen of the product says. */
export function notify(text: string, offer = false): void {
  nextNotice += 1
  set({ notice: { key: nextNotice, text, at: performance.now(), offer } })
}

/** The page that a notice was about is on its way for so long; then another page ends the notice. */
const SAME_PAGE_MS = 2_500
function moved(url: string): void {
  const { notice } = state
  if (notice === undefined || notice.offer) return
  if (pathOf(url).startsWith('/sign-in') || performance.now() - notice.at > SAME_PAGE_MS) {
    set({ notice: undefined })
  }
}

/* ---- the worker ---- */

/** What the worker says while it starts, with the share of the wait that is over. */
const STEPS: Readonly<Record<string, number>> = {
  'Starting PostgreSQL': 0.8,
  'Starting CoForms': 0.92,
}

/**
 * Start the worker. A sandboxed page has no origin, so only a worker from a blob
 * starts there. A page with a strict policy may refuse exactly that one, and
 * the same script then loads by its address.
 */
async function startWorker(packed: ArrayBuffer): Promise<Worker> {
  const awake = (next: Worker): Promise<Worker> =>
    new Promise((resolve, reject) => {
      next.onmessage = () => resolve(next)
      next.onerror = (event) => reject(new Error(event.message || 'The worker did not start.'))
      setTimeout(() => reject(new Error('The worker did not answer.')), 15_000)
    })
  try {
    const script = await new Response(
      // SAFETY: the DOM types name the two ends of a gzip stream differently.
      new Blob([packed])
        .stream()
        .pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array>)
    ).blob()
    const address = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }))
    try {
      return await awake(new Worker(address))
    } finally {
      URL.revokeObjectURL(address)
    }
  } catch {
    return awake(new Worker(new URL('server.js', document.baseURI)))
  }
}

/** Counts the starts, so that an answer of an earlier one is not heard. */
let round = 0

/** Start the server, with the saved database or, when it is `fresh`, with the demo as it was. */
export async function start(
  options: { readonly fresh?: boolean; readonly note?: string } = {}
): Promise<void> {
  round += 1
  const mine = round
  worker?.terminate()
  worker = undefined
  readers.clear()
  early = []
  known = gate()
  running = gate()
  seen = gate()
  loading.begin()
  set({ ...EMPTY, theme: state.theme })
  // The first screen loads beside the server and waits for it.
  set({ panes: [paneOf('main', '/', undefined)] })
  storage ??= await openStorage()
  const saved =
    storage !== undefined && options.fresh !== true
      ? await readRecord(storage).catch(() => undefined)
      : undefined
  if (saved !== undefined) keepStored((saved.page as Partial<Kept> | undefined)?.stored ?? {})
  const ahead = at - Date.now()
  const fresh = options.fresh === true ? { fresh: true } : {}
  const examples = site.snapshot.key
  post({
    type: 'boot',
    build,
    control,
    examples,
    at,
    ...fresh,
    ...(saved === undefined ? { ahead } : {}),
  })
  try {
    if (saved === undefined) {
      recordOfBuild = await firstOf()
      if (mine !== round) return
      if (document.location.hash === '') {
        preview(recordOfBuild, ahead)
        // The first screen has the network to itself, unless it takes long.
        await Promise.race([seen.passed, new Promise((resolve) => setTimeout(resolve, 5_000))])
      }
    }
    let awake: Promise<void> | undefined
    const { snapshot, ...always } = site
    await download(
      storage,
      saved === undefined ? { ...always, snapshot } : always,
      (name, bytes) => {
        if (mine !== round) return
        if (name === 'first') return
        if (name !== 'server') return post({ type: 'part', name, bytes })
        awake = startWorker(bytes).then((next) => {
          if (mine !== round) return next.terminate()
          worker = next
          next.onerror = (event) => loading.fail(event.message || 'The server stopped.', again)
          next.onmessage = (event: MessageEvent<FromWorker>) => fromWorker(event.data, options.note)
          for (const [message, transfer] of early.splice(0)) post(message, transfer)
        })
        // The error is the one of this function, below.
        awake.catch(() => {})
      },
      (text, share) => loading.say(text, share * 0.75)
    )
    performance.mark('downloaded')
    await awake
  } catch (error) {
    if (mine === round) loading.fail(error instanceof Error ? error.message : String(error), again)
  }
}
const again = (): void => void start()

/** What the build recorded, read once. */
let recordOfBuild: First | undefined
async function firstOf(): Promise<First> {
  if (recordOfBuild !== undefined) return recordOfBuild
  let packed = new ArrayBuffer(0)
  await download(
    storage,
    { first: first as SiteFile },
    (_, bytes) => {
      packed = bytes
    },
    () => {}
  )
  return new Response(
    // SAFETY: the DOM types name the two ends of a gzip stream differently.
    new Blob([packed])
      .stream()
      .pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array>)
  ).json()
}

/** The emails of the days before the first visit, which are old news. */
const oldMails = (of: First): readonly Mail[] =>
  of.mails.map((mail) => ({ ...mail, id: crypto.randomUUID(), unread: false }))

/** Show the first screen of a new workspace from the record, while the server starts. */
function preview(of: First, ahead: number): void {
  const [pane] = state.panes
  const { person } = of
  set({
    ready: true,
    people: of.people,
    ahead,
    mails: oldMails(of),
    hint: true,
    panes: [
      {
        ...pane,
        person,
        frames: pane.frames.map((frame) => ({
          ...frame,
          principal: person,
          recorded: of.recorded,
        })),
      },
    ],
  })
  record('replace')
  known.open()
}

function fromWorker(message: FromWorker, note?: string): void {
  if (message.type === 'progress') loading.say(message.text, STEPS[message.text] ?? 0.78)
  else if (message.type === 'failed') loading.fail(message.error, again)
  else if (message.type === 'unusable') {
    console.warn('the saved workspace does not open:', message.reason)
    void start({
      fresh: true,
      note: 'The workspace that this browser kept does not open in this version. It starts again with the original data.',
    })
  } else if (message.type === 'untouched') {
    void start({
      fresh: true,
      note: 'CoForms was updated since your last visit. You had changed nothing here, so the workspace has the new examples.',
    })
  } else if (message.type === 'fonts') void sendFonts()
  else if (message.type === 'keeping') set({ keeping: message.state })
  else if (message.type === 'mail') {
    const { at, message: letter } = message
    const mail = { at, message: letter, id: crypto.randomUUID(), unread: true }
    set({ mails: [mail, ...state.mails].slice(0, 300) })
    keep()
  } else if (message.type === 'ready') begin(message, note)
}

/** The first PDF waits for its fonts. Without them it has the plain ones, so a failure is no news. */
async function sendFonts(): Promise<void> {
  let bytes = new ArrayBuffer(0)
  await download(
    storage,
    { fonts: fonts as SiteFile },
    (_, come) => {
      bytes = come
    },
    () => {}
  ).catch(() => {})
  post({ type: 'part', name: 'fonts', bytes })
}

/** The server runs: show who the visitor was, or the first person. */
function begin(message: FromWorker & { type: 'ready' }, note: string | undefined): void {
  const { people } = message
  performance.mark('live')
  setTimeout(
    () => void settle(storage, { ...site, fonts, first } as Record<SiteName, SiteFile>),
    3_000
  )
  if (state.ready) {
    // The first screen showed from the record, and the visitor may have gone on.
    set({ live: true })
    running.open()
    for (const { id, frames } of state.panes) showLate(id, frames.at(-1)?.key)
    if (note !== undefined) notify(note)
    return
  }
  // What an earlier build kept has another form, and only its database counts.
  const before = message.saved?.page as Partial<Kept> | undefined
  const kept = before?.stored === undefined ? undefined : (before as Kept)
  const knownOr = (id: string | undefined): string =>
    people.some((person) => person.id === id)
      ? (id as string)
      : (recordOfBuild?.person ?? message.start)
  const [main, second] = kept?.screens ?? []
  const [pane] = state.panes
  const person = knownOr(main?.person)
  const url = main?.url ?? '/'
  // The frame that waits is told who it is when it starts, so it does not load twice.
  const waiting = pane.frames.map((frame) => ({ ...frame, url, principal: person }))
  set({
    ready: true,
    live: true,
    people,
    ahead: message.ahead,
    mails: kept?.mails ?? (recordOfBuild === undefined ? [] : oldMails(recordOfBuild)),
    opened: kept?.opened ?? [],
    hint: kept === undefined,
    tasks: kept?.tasks ?? false,
    panes: [
      { ...pane, person, url, frames: waiting },
      ...(second === undefined || !wide.matches
        ? []
        : [paneOf('second', second.url, knownOr(second.person))]),
    ],
  })
  record('replace')
  known.open()
  running.open()
  for (const { id, frames } of state.panes) showLate(id, frames.at(-1)?.key)
  if (note !== undefined) notify(note)
  else if (message.saved !== undefined && message.saved.build !== build) {
    const kept = 'CoForms was updated since your last visit. Your work is still here'
    if (message.saved.earlier) notify(`${kept}, on the earlier examples.`, true)
    else notify(`${kept}.`)
  }
  const named = TASKS.find(({ name }) => `#${name}` === document.location.hash)
  if (named !== undefined) void openTask(named.name)
  else if (document.location.hash.startsWith('#/')) open('main', document.location.hash.slice(1))
}

/** Give the worker what the next visit needs beside the database. */
function keep(now = false): void {
  if (!state.ready) return
  const page: Kept = {
    mails: state.mails,
    screens: state.panes.map(({ person, url }) => ({
      ...(person === undefined ? {} : { person }),
      url,
    })),
    tasks: state.tasks,
    opened: state.opened,
    stored,
  }
  post({ type: 'keep', page, ...(now ? { now } : {}) })
}
// A phone ends a page in the background without a word, so save when it goes there.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') keep(true)
})
addEventListener('pagehide', () => keep(true))

/* ---- the devices ---- */

/** Two people fit side by side on this window. */
export const wide = matchMedia('(width >= 1100px)')
wide.addEventListener('change', () => {
  if (!wide.matches) closeSecond()
})

const elements = new Map<number, HTMLIFrameElement>()
/** Name the element of a frame, so its messages are heard. */
export function mounted(key: number, element: HTMLIFrameElement | null): void {
  if (element === null) elements.delete(key)
  else elements.set(key, element)
}

function frameOf(url: string, principal: string | undefined): Frame {
  nextFrame += 1
  return { key: nextFrame, url, ...(principal === undefined ? {} : { principal }) }
}
const paneOf = (id: PaneId, url: string, person: string | undefined): Pane => ({
  id,
  person,
  url,
  frames: [frameOf(url, person)],
  shown: false,
})

function change(id: PaneId, next: (pane: Pane) => Pane): void {
  set({ panes: state.panes.map((pane) => (pane.id === id ? next(pane) : pane)) })
}

/** Start the interface of a device again at an address, perhaps as another person. */
function load(id: PaneId, url: string, person?: string): void {
  const before = state.panes.find((pane) => pane.id === id)
  // A frame that never showed may not have signed its person in.
  const waiting = before?.shown === true ? undefined : before?.frames.at(-1)?.principal
  const frame = frameOf(url, person ?? waiting)
  change(id, (pane) => ({
    ...pane,
    url,
    person: person ?? pane.person,
    // The page before stays until the next one shows; one that never showed goes at once.
    frames: [...(pane.shown ? pane.frames.slice(-1) : pane.frames.slice(0, -1)), frame],
    shown: false,
  }))
  showLate(id, frame.key)
}

/** A page that shows no heading must not wait behind the outline or the page before it. */
function showLate(id: PaneId, key: number | undefined): void {
  if (key !== undefined) {
    void running.passed.then(() => setTimeout(() => showed(id, key), 8_000))
  }
}

function showed(id: PaneId, key: number): void {
  const pane = state.panes.find((each) => each.id === id)
  const last = pane?.frames.at(-1)
  if (pane === undefined || last?.key !== key || pane.shown) return
  change(id, (each) => ({ ...each, frames: [last], shown: true }))
  if (id !== 'main') return
  if (loading.done()) performance.mark('shown')
  seen.open()
  // The keys of the product work without a click into it first.
  if (document.activeElement === document.body && matchMedia('(pointer: fine)').matches) {
    elements.get(key)?.focus({ preventScroll: true })
  }
}

/** Act as another person on this device. */
export function viewAs(id: PaneId, person: string, url = '/'): void {
  if (state.notice?.offer !== true) set({ notice: undefined })
  load(id, url, person)
  record('push')
  keep()
}

/** Look at the same page as another person, or at their inbox when they may not open it. */
export async function switchTo(id: PaneId, person: string): Promise<void> {
  const before = state.panes.find((pane) => pane.id === id)
  if (before === undefined) return
  // The page where one chooses a person is nobody's: who is chosen there goes to their inbox.
  const now = pathOf(before.url)
  let url = now.startsWith('/sign-in') ? '/' : now
  // While the server starts nobody can say, and the product then says it on the page.
  const may = !state.live || (await opens(person, url).catch(() => false))
  // An inbox opens for everybody. The request that was open in it may not.
  const chosen = chosenIn(url)
  if (chosen !== undefined) {
    const open = state.live && (await reads(person, `/api/v1/instances/${chosen}`))
    if (!open) url = '/inbox'
  }
  // Somebody else was chosen, or another page opened, while the server answered.
  if (state.panes.find((pane) => pane.id === id)?.frames.at(-1) !== before.frames.at(-1)) return
  viewAs(id, person, may ? url : '/')
  if (may) return
  const name = state.people.find((each) => each.id === person)?.displayName
  notify(`${name} has no access to that page. This is their inbox.`)
}

const pathOf = (address: string): string => {
  const { pathname, search } = new URL(address, 'https://coforms.preview')
  return pathname + search
}

/** The request that is open in the inbox at this address. */
const chosenIn = (address: string): string | undefined => {
  const { pathname, searchParams } = new URL(address, 'https://coforms.preview')
  return pathname === '/inbox' ? (searchParams.get('request') ?? undefined) : undefined
}

/** What a page of the administration asks for, as the navigation of the product has it (shell/nav.ts). */
const NEEDS: Readonly<Record<string, readonly string[]>> = {
  people: ['org.grants'],
  access: ['org.grants'],
  email: ['org.grants'],
  audit: ['org.grants'],
  groups: ['org.grants', 'org.teams'],
  connections: ['org.connectors'],
  forms: ['flow.build', 'flow.edit'],
}

/** Whether the server opens a page for a person. */
async function opens(person: string, url: string): Promise<boolean> {
  const [, part = '', name] = url.replace(/\?.*$/, '').split('/')
  if (part === '' || part === 'inbox') return true
  if (part === 'requests' && name === 'new') return true
  if (part === 'drafts') return name === undefined
  if (name !== undefined && part === 'requests') return reads(person, `/api/v1/instances/${name}`)
  if (name !== undefined && name !== 'new' && part === 'forms') {
    return reads(person, `/api/v1/flows/${name}/draft`)
  }
  if (name !== undefined && part === 'reports')
    return reads(person, `/api/v1/flows/${name}/performance`)
  const needs = NEEDS[part]
  if (needs === undefined) return true
  const session = (await (
    await readerOf(person)
  )('/api/v1/session')) as {
    readonly grants: readonly Grant[]
  }
  return session.grants.some((grant) => grant.scopes.some((scope) => needs.includes(scope)))
}

const reads = async (person: string, address: string): Promise<boolean> =>
  (await readerOf(person))(address).then(
    () => true,
    () => false
  )

/** Open an address on a device, as the same person. */
export function open(id: PaneId, url: string): void {
  load(id, url)
  record('push')
  keep()
}

/** A second person beside the first: on the same page when somebody else works on it too. */
export async function openSecond(): Promise<void> {
  if (!wide.matches || state.panes.length === 2) return
  const [main] = state.panes
  const other = await besides(main).catch(() => undefined)
  if (state.panes.length === 2) return
  const person = state.people.find((each) => each.does !== undefined && each.id !== main.person)
  const [url, id] = other === undefined ? ['/', person?.id] : [main.url, other]
  set({ panes: [state.panes[0], paneOf('second', url, id)], view: 'product' })
  record('replace')
  keep()
}

/** Somebody else who can open the request or the form that a device shows, and most likely works on it. */
async function besides(pane: Pane): Promise<string | undefined> {
  const { pathname } = new URL(pane.url, 'https://coforms.preview')
  const [, part, name] = pathname.split('/')
  if (pane.person === undefined || name === undefined || name === 'new') return undefined
  const main = state.people.filter((each) => each.does !== undefined).map((each) => each.id)
  const mine = await readerOf(pane.person)
  let likely: readonly string[]
  let address: string
  if (part === 'requests') {
    address = `/api/v1/instances/${name}`
    const { items } = (await mine('/api/v1/instances?limit=200')) as { items: readonly Row[] }
    const row = items.find((each) => each.id === name || each.number === name)
    likely = [
      ...(row?.starter === undefined ? [] : [row.starter.id]),
      ...(row?.assignees ?? []).map((each) => each.id),
      ...main,
    ]
  } else if (part === 'forms') {
    address = `/api/v1/flows/${name}/draft`
    const grants = (await mine(`/api/v1/flows/${name}/grants`)) as readonly Grant[]
    likely = grants
      .filter((each) => each.scopes.includes('flow.edit'))
      .map((each) => each.principal)
  } else return undefined
  const known = new Set(state.people.map((each) => each.id))
  for (const id of new Set(likely)) {
    if (id === pane.person || !known.has(id)) continue
    if (await reads(id, address)) return id
  }
  return undefined
}
type Row = {
  readonly id: string
  readonly number?: string
  readonly starter?: { readonly id: string }
  readonly assignees: readonly { readonly id: string }[]
}
type Grant = { readonly principal: string; readonly scopes: readonly string[] }

export function closeSecond(): void {
  if (state.panes.length < 2) return
  set({ panes: state.panes.slice(0, 1) })
  post({ type: 'leave', id: 'second' })
  record('replace')
  keep()
}

/* ---- the history: the browser's Back goes through the pages of the product ---- */

type Entry = { readonly main: string; readonly second?: string; readonly view: State['view'] }

function record(how: 'push' | 'replace'): void {
  const [main, second] = state.panes
  const entry: Entry = {
    main: main.url,
    ...(second === undefined ? {} : { second: second.url }),
    view: state.view,
  }
  try {
    // The address stays as it is: a host may know this page by nothing else.
    if (how === 'push') history.pushState(entry, '')
    else history.replaceState(entry, '')
  } catch {
    // Safari refuses more than a hundred in half a minute.
  }
}

addEventListener('popstate', (event: PopStateEvent) => {
  const entry = event.state as Entry | null
  if (entry?.main === undefined || !state.ready) return
  set({ view: entry.view })
  for (const pane of state.panes) {
    const url = entry[pane.id]
    if (url === undefined || url === pane.url) continue
    change(pane.id, (each) => ({ ...each, url }))
    tell(pane, { type: 'travel', url })
  }
  keep()
})

const tell = (pane: Pane, message: ToFrame): void =>
  elements.get(pane.frames.at(-1)?.key ?? -1)?.contentWindow?.postMessage(message, '*')

addEventListener('message', (event: MessageEvent<FromFrame>) => {
  if (event.source === null) return
  for (const pane of state.panes) {
    const frame = pane.frames.at(-1)
    if (frame === undefined || elements.get(frame.key)?.contentWindow !== event.source) continue
    if (event.data.type === 'hello') {
      void known.passed.then(() => connect(pane.id, frame.key))
    } else heard(pane, frame.key, event.data)
  }
})

function heard(pane: Pane, key: number, message: FromFrame): void {
  const { id } = pane
  if (message.type === 'url') {
    if (message.url === pane.url) return
    moved(message.url)
    change(id, (each) => ({ ...each, url: message.url }))
    record(message.how)
    keep()
  } else if (message.type === 'go') history.go(message.by)
  else if (message.type === 'load') {
    moved(message.url)
    load(id, message.url)
    record(message.url === pane.url ? 'replace' : 'push')
    keep()
  } else if (message.type === 'person') {
    if (message.id !== pane.person) change(id, (each) => ({ ...each, person: message.id }))
  } else if (message.type === 'shown') showed(id, key)
  else if (message.type === 'title') {
    if (id === 'main') document.title = message.title
  } else if (message.type === 'stored') {
    const { [message.key]: _, ...rest } = stored
    keepStored(message.value === null ? rest : { ...rest, [message.key]: message.value })
    for (const other of state.panes) if (other.id !== id) tell(other, message)
    keep()
  } else if (message.type === 'file') set({ file: { name: message.name, bytes: message.bytes } })
  else if (message.type === 'refused') {
    notify(
      message.what === 'print'
        ? 'This workspace cannot print. An installed CoForms opens the print dialog here.'
        : 'The file did not open.'
    )
  }
}

/** Give a device that says hello its port, its address and its person. */
function connect(id: PaneId, key: number): void {
  const frame = state.panes.find((pane) => pane.id === id)?.frames.at(-1)
  const to = elements.get(key)?.contentWindow
  if (frame?.key !== key || !to) return
  const channel = new MessageChannel()
  post({ type: 'device', id }, [channel.port1])
  const message: Start = {
    type: 'start',
    url: frame.url,
    ahead: state.ahead,
    stored,
    ...(frame.principal === undefined ? {} : { principal: frame.principal }),
    ...(frame.recorded === undefined || state.live ? {} : { recorded: frame.recorded }),
  }
  to.postMessage(message, { targetOrigin: '*', transfer: [channel.port2] })
}

/** The theme that a person chose in the product is the theme of this page. */
function keepStored(next: Readonly<Record<string, string>>): void {
  stored = { ...next }
  const chosen = /^"(light|dark)"$/.exec(stored[THEME] ?? '')?.[1] as 'light' | 'dark' | undefined
  const theme = chosen ?? 'system'
  document.documentElement.style.colorScheme = chosen ?? 'light dark'
  if (theme !== state.theme) set({ theme })
}

/* ---- the tasks ---- */

const readers = new Map<string, Promise<Read>>()

/** Read the API as a person, on a port that no screen uses. */
function readerOf(person: string): Promise<Read> {
  const before = readers.get(person)
  if (before !== undefined) return before
  const channel = new MessageChannel()
  post({ type: 'device', id: `reader-${person}` }, [channel.port1])
  const reader = readAs(person, channel.port2)
  readers.set(person, reader)
  return reader
}

export async function openTask(name: TaskName): Promise<void> {
  const task = TASKS.find((each) => each.name === name)
  const person = task === undefined ? undefined : personOf(task.email)
  if (task === undefined || person === undefined) return
  try {
    const url = await task.find(await readerOf(person.id))
    if (url === undefined) return notify('Nothing waits for this person now.')
    const opened = state.opened.includes(name) ? state.opened : [...state.opened, name]
    set({ view: 'product', tasks: false, opened })
    viewAs('main', person.id, url)
  } catch (error) {
    notify(`This did not open: ${error instanceof Error ? error.message : String(error)}`)
  }
}
addEventListener('hashchange', () => {
  const { hash } = document.location
  const named = TASKS.find(({ name }) => `#${name}` === hash)
  if (!state.ready) return
  if (named !== undefined) void openTask(named.name)
  else if (hash.startsWith('#/')) open('main', hash.slice(1))
})

export const personOf = (email: string | undefined): DemoPerson | undefined =>
  state.people.find((person) => person.email === email)

export function showTasks(tasks: boolean): void {
  set({ tasks, hint: false, ...(tasks ? { view: 'product' } : {}) })
  keep()
}

/* ---- the rest of the page ---- */

export function show(view: State['view']): void {
  if (view === state.view) return
  // Out of the outbox goes back where it was opened, so Back does not open it again.
  if (view === 'product' && (history.state as Entry | null)?.view === 'outbox') history.back()
  set({ view })
  if (view === 'outbox') record('push')
}

export function read(id: string): void {
  set({ mails: state.mails.map((mail) => (mail.id === id ? { ...mail, unread: false } : mail)) })
  keep()
}

/** Open the page that a message links to as the person it went to. */
export function openMail(person: string, url: string): void {
  const at = state.panes.find((pane) => pane.person === person) ?? state.panes[0]
  set({ view: 'product' })
  viewAs(at.id, person, url)
}

export const closeFile = (): void => set({ file: undefined })

/** Move the clock of the workspace on, so what is due by then happens now. */
export function nextDay(): void {
  const sent = state.mails.length
  const ahead = state.ahead + DAY
  set({ ahead })
  post({ type: 'clock', ahead })
  for (const pane of state.panes) load(pane.id, pane.url)
  // The worker looks for due reminders every second.
  setTimeout(() => {
    const more = state.mails.length - sent
    const mail = `${more} new ${more === 1 ? 'email' : 'emails'} in the outbox.`
    notify(`The clock moved on one day. ${more === 0 ? 'No reminder was due.' : mail}`)
  }, 2_500)
}

export const askReset = (asking: boolean): void => set({ asking })

export const reset = (): void => {
  stored = {}
  void start({ fresh: true })
}
