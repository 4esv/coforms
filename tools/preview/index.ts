// The browser edition: the page around the devices. It downloads PostgreSQL and
// the server, starts them in a worker, and shows one or two devices, each an
// iframe with a person of its own. The Mail tab shows what the server would
// have sent. The worker saves the database (saved.ts); this page tells it what
// to keep beside it, so a reload shows the same people on the same pages.

import {
  avatar,
  button,
  dialog,
  empty,
  h,
  icon,
  menu,
  relativeTime,
  toast,
} from '../../interface/app/ui.js'
import { type Read, readAs } from './client.js'
import { download, type SiteFile, type SiteName, settle } from './download.js'
import type { FromFrame, Start } from './frame.js'
import { ORIGIN } from './origin.js'
import type { DrawPdf } from './pdf.js'
import { openStorage, readRecord } from './saved.js'
import { type Scene, TRIES, type Try } from './tries.js'
import type { DemoPerson, FromWorker, Keeping, ToWorker } from './worker.js'

const DAY = 24 * 3_600_000

// @ts-expect-error: the build answers the names and sizes of the files it wrote
import files, { at, build, control, version } from 'virtual:site'

const site = files as Record<SiteName, SiteFile>

type Mail = Extract<FromWorker, { type: 'mail' }> & { unread?: boolean }

type Side = 'left' | 'right'

/** One device: a person, an address and the iframe that shows them. */
type Device = {
  readonly id: Side
  readonly root: HTMLElement
  readonly who: HTMLSelectElement
  readonly body: HTMLElement
  /** The edge that shows while the other screen is in front, on a phone. */
  readonly edge: HTMLElement
  frame?: HTMLIFrameElement
  url: string
  person?: string
  /** The person to become at the next start. */
  become?: string
}

/** What the page keeps beside the database, for the next visit. */
type Kept = {
  readonly mails: readonly Mail[]
  readonly screens: readonly { readonly person?: string; readonly url: string }[]
  readonly front: Side
  readonly stacked: boolean
  readonly tried: readonly string[]
  readonly triesHidden: boolean
}

let worker: Worker | undefined
let storage: IDBDatabase | undefined
let people: readonly DemoPerson[] = []
let first = ''
let ahead = 0
let mails: Mail[] = []
let devices: Device[] = []
let keeping: Keeping = 'saving'
/** Which screen is in front when a phone shows one at a time. */
let front: Side = 'left'
let stacked = false
let tried: string[] = []
let triesHidden = false
/** The server answers: a device that starts earlier waits for this. */
let running: Promise<void> = Promise.resolve()
let run: () => void = () => {}
let started = false

const narrow = matchMedia('(max-width: 899px)')

const stage = h('div', { class: 'stage' })
const mailbox = h('section', { class: 'mailbox', hidden: true, aria: { label: 'Mail' } })
const day = h('span', { class: 'state-day' })
const kept = h('span', { class: 'state-kept', role: 'status' })
const state = h(
  'button',
  { type: 'button', class: 'state', title: 'About this demo', onClick: () => void about() },
  day,
  kept
)
const badge = h('span', { class: 'count count-new', hidden: true })
const appTab = h('button', { type: 'button', class: 'tab', onClick: () => show('app') }, 'App')
const mailTab = h(
  'button',
  { type: 'button', class: 'tab', onClick: () => show('mail') },
  'Mail ',
  badge
)
const beside = h(
  'button',
  {
    type: 'button',
    class: 'btn btn-quiet beside',
    aria: { label: 'Side by side' },
    onClick: () => (devices.length === 2 ? closeSecond() : openSecond()),
  },
  h('span', { class: 'two', aria: { hidden: 'true' } }, h('i'), h('i')),
  h('span', { class: 'beside-label' }, 'Side by side')
)
const menuHost = h('span', { class: 'menu-host' })
const tries = h('nav', { class: 'tries', hidden: true, aria: { label: 'Things to try' } })
const bar = h(
  'header',
  { class: 'preview-bar', hidden: true },
  h('div', { class: 'preview-tabs' }, appTab, mailTab),
  beside,
  state,
  menuHost
)
// A press inside a screen goes to its iframe, so the open menu never hears it.
addEventListener('blur', () => {
  menuHost.querySelector<HTMLElement>('[aria-expanded="true"]')?.click()
})
document.body.append(bar, tries, stage, mailbox)

/** The menu says what the page can do now, so it is made again when that changes. */
function renderMenu(): void {
  const both = devices.length === 2 && narrow.matches
  menuHost.replaceChildren(
    menu(button({ label: 'More', kind: 'quiet', icon: 'more', iconOnly: true }), [
      ...(both
        ? [
            {
              label: stacked ? 'One screen at a time' : 'Stack the two screens',
              icon: 'stack' as const,
              onSelect: () => {
                stacked = !stacked
                layout()
                keep()
              },
            },
          ]
        : []),
      { label: 'Move on one day', icon: 'clock', onSelect: nextDay },
      { label: 'Things to try', icon: 'check', onSelect: () => hideTries(false) },
      { label: 'About this demo', icon: 'eye', onSelect: () => void about() },
      { label: 'Start over', kind: 'danger', icon: 'undo', onSelect: () => void startOver() },
    ])
  )
}

const post = (message: ToWorker, transfer: Transferable[] = []): void =>
  worker?.postMessage(message, transfer)

/** The first words of the page are in index.html, so they show before this script runs. */
const loading = (() => {
  const find = (selector: string) => document.querySelector(selector) as HTMLElement
  const root = find('.loading')
  const line = find('.loading-line')
  const meter = find('.loading progress') as HTMLProgressElement
  const problem = h('div', { class: 'loading-problem' })
  root.append(problem)
  return {
    root,
    say: (text: string, value: number) => {
      line.textContent = text
      meter.value = value
    },
    begin: () => {
      problem.replaceChildren()
      meter.hidden = false
      root.classList.remove('loading-done')
      document.body.append(root)
    },
    done: () => {
      root.classList.add('loading-done')
      setTimeout(() => {
        if (root.classList.contains('loading-done')) root.remove()
      }, 200)
    },
    fail: (error: string) => {
      loading.begin()
      line.textContent = 'CoForms could not start in this browser.'
      meter.hidden = true
      problem.append(
        h('pre', { class: 'loading-error' }, error),
        button({ label: 'Try again', kind: 'primary', onClick: () => void start() })
      )
    },
  }
})()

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
async function start(options: { readonly fresh?: boolean; readonly note?: string } = {}) {
  round += 1
  const mine = round
  worker?.terminate()
  worker = undefined
  readers.clear()
  started = false
  running = new Promise((resolve) => {
    run = resolve
  })
  mails = []
  front = 'left'
  tried = []
  triesHidden = false
  bar.hidden = true
  tries.hidden = true
  mailbox.hidden = true
  stage.hidden = false
  loading.begin()
  loading.say('Downloading', 0)
  for (const device of devices) device.root.remove()
  devices = []
  // The first screen loads beside the server and waits for it.
  openDevice('left')
  storage ??= await openStorage()
  const saved =
    storage !== undefined && options.fresh !== true
      ? await readRecord(storage).catch(() => undefined)
      : undefined
  try {
    // A part that arrives before the worker runs waits here.
    const early: ToWorker[] = [
      {
        type: 'boot',
        build,
        control,
        at,
        ...(options.fresh === true ? { fresh: true } : {}),
      },
    ]
    const send = (message: ToWorker): void => {
      if (worker === undefined) early.push(message)
      else post(message)
    }
    let awake: Promise<void> | undefined
    const { snapshot, ...always } = site
    await download(
      storage,
      saved === undefined ? { ...always, snapshot } : always,
      (name, bytes) => {
        if (mine !== round) return
        if (name !== 'server') return send({ type: 'part', name, bytes })
        awake = startWorker(bytes).then((next) => {
          if (mine !== round) return next.terminate()
          worker = next
          next.onerror = (event) => loading.fail(event.message || 'The server stopped.')
          next.onmessage = (event: MessageEvent<FromWorker>) => fromWorker(event.data, options.note)
          for (const message of early.splice(0)) post(message)
        })
        // The error is the one of this function, below.
        awake.catch(() => {})
      },
      (text, share) => loading.say(text, share * 0.75)
    )
    await awake
  } catch (error) {
    if (mine === round) loading.fail(error instanceof Error ? error.message : String(error))
  }
}

function fromWorker(message: FromWorker, note?: string): void {
  if (message.type === 'progress') loading.say(message.text, STEPS[message.text] ?? 0.78)
  else if (message.type === 'failed') loading.fail(message.error)
  else if (message.type === 'unusable') {
    console.warn('the saved demo does not open:', message.reason)
    void start({
      fresh: true,
      note: 'What you did here before does not open in this version, so the demo starts from the beginning.',
    })
  } else if (message.type === 'keeping') {
    keeping = message.state
    renderBar()
  } else if (message.type === 'mail') {
    const to = message.message.to
    mails = [{ ...message, unread: true }, ...mails].slice(0, 200)
    const reader = people.find((person) => person.email === to)?.id
    for (const device of devices) if (device.person === reader) mark(device)
    renderMail()
    keep()
  } else if (message.type === 'ready') begin(message, note)
}

/** The server runs: show who the visitor was, or the first person. */
function begin(message: FromWorker & { type: 'ready' }, note: string | undefined): void {
  people = message.people
  first = message.start
  ahead = message.ahead
  const before = message.saved?.page as Kept | undefined
  const known = (id: string | undefined): string =>
    people.some((person) => person.id === id) ? (id as string) : first
  if (before !== undefined) {
    mails = [...before.mails]
    stacked = before.stacked
    tried = [...before.tried]
    triesHidden = before.triesHidden
  }
  const [left, right] = before?.screens ?? []
  const [device] = devices
  fillPeople(device)
  device.become = known(left?.person)
  device.url = left?.url ?? '/'
  setPerson(device, device.become)
  if (right !== undefined) become(openDevice('right'), known(right.person), right.url)
  started = true
  bar.hidden = false
  layout()
  bringForward(before?.front ?? 'left', false)
  renderTries()
  renderBar()
  run()
  // The interface shows its first page a moment after its person signs in.
  setTimeout(loading.done, 2_500)
  if (note !== undefined) notify(note)
  else if (message.saved !== undefined && message.saved.build !== build) {
    notify('CoForms has changed since your last visit. What you did here is still there.')
  }
  setTimeout(() => void settle(storage, site), 3_000)
  void openNamed()
}

/** A notice that stays long enough to read. */
const notify = (text: string): void => toast(text, { action: { label: 'Close', run: () => {} } })

/** Give the worker what the next visit needs beside the database. */
function keep(now = false): void {
  if (!started) return
  const page: Kept = {
    mails,
    screens: devices.map(({ person, url }) => ({
      ...(person === undefined ? {} : { person }),
      url,
    })),
    front,
    stacked,
    tried,
    triesHidden,
  }
  post({ type: 'keep', page, ...(now ? { now } : {}) })
}
// A phone ends a page in the background without a word, so save when it goes there.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') keep(true)
})
addEventListener('pagehide', () => keep(true))

/** Open a screen for nobody yet. */
function openDevice(id: Side): Device {
  const who = h('select', {
    aria: { label: 'Act as' },
    onChange: () => become(device, who.value),
  })
  const body = h('div', { class: 'device-body' })
  const iconButton = (name: 'left' | 'close', label: string, run: () => void) =>
    h(
      'button',
      { type: 'button', class: 'device-button', aria: { label }, onClick: run },
      icon(name)
    )
  const edge = h('button', {
    type: 'button',
    class: 'device-edge',
    onClick: () => bringForward(id),
  })
  const root = h(
    'section',
    { class: 'device', dataset: { device: id } },
    h(
      'div',
      { class: 'device-head' },
      iconButton('left', 'Back', () =>
        device.frame?.contentWindow?.postMessage({ type: 'back' }, '*')
      ),
      h('span', { class: 'device-who' }, who),
      id === 'right' ? iconButton('close', 'Close this screen', closeSecond) : null
    ),
    body,
    edge
  )
  const device: Device = { id, root, who, body, edge, url: '/' }
  devices.push(device)
  stage.append(root)
  fillPeople(device)
  if (id === 'left') load(device, '/')
  return device
}

function fillPeople({ who }: Device): void {
  who.replaceChildren(
    ...people.map((each) =>
      h(
        'option',
        { value: each.id },
        each.title === undefined ? each.displayName : `${each.displayName}, ${each.title}`
      )
    )
  )
}

/** Load a device again as a person, on the first page or on a given one. */
function become(device: Device, person: string, url = '/'): void {
  device.become = person
  setPerson(device, person)
  load(device, url)
  keep()
}

/** Start the interface of a device at an address. */
function load(device: Device, url: string): void {
  device.url = url
  device.root.classList.remove('device-changed')
  // A new element each time, so the page's own history stays as it was.
  const frame = h('iframe', {
    title: device.person === undefined ? 'CoForms' : `CoForms as ${nameOf(device.person)}`,
    src: new URL('app.html', document.baseURI).href,
  })
  device.frame = frame
  device.body.replaceChildren(frame)
}

/** On a phone, one of two screens is in front and the edge of the other shows beside it. */
const oneAtATime = (): boolean => devices.length === 2 && narrow.matches && !stacked

/** Arrange the screens for the width of the page and the choice of the visitor. */
function layout(): void {
  stage.dataset.layout =
    devices.length < 2 ? 'one' : narrow.matches ? (stacked ? 'stack' : 'swipe') : 'row'
  bringForward(front, false)
  renderMenu()
  renderBar()
}
narrow.addEventListener('change', layout)

/** Show a screen, by a slide when the visitor asked for it. */
function bringForward(id: Side, slide = true): void {
  settleFront(devices.length < 2 ? 'left' : id)
  if (!oneAtATime()) return
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  stage.scrollTo({
    left: front === 'right' ? stage.scrollWidth : 0,
    behavior: slide && !still ? 'smooth' : 'instant',
  })
}

/** Say which screen is in front. The other one keeps running and takes no focus. */
function settleFront(id: Side): void {
  const changed = front !== id
  front = id
  stage.dataset.front = id
  for (const device of devices) {
    const hidden = oneAtATime() && device.id !== id
    device.body.inert = hidden
    device.edge.hidden = !hidden
    if (!hidden) device.root.classList.remove('device-changed')
    renderEdge(device)
  }
  if (changed) keep()
}

/** Something changed on this screen: its edge says so while the other one is in front. */
function mark(device: Device): void {
  if (!oneAtATime() || device.id === front) return
  device.root.classList.add('device-changed')
  renderEdge(device)
}

function renderEdge(device: Device): void {
  const name = nameOf(device.person)
  const changed = device.root.classList.contains('device-changed')
  device.edge.setAttribute(
    'aria-label',
    changed ? `Go to ${name}, something changed there` : `Go to ${name}`
  )
  device.edge.replaceChildren(h('span', null, name.split(' ')[0]), h('i', { class: 'dot' }))
}

let scrolled: ReturnType<typeof setTimeout> | undefined
stage.addEventListener(
  'scroll',
  () => {
    clearTimeout(scrolled)
    // The slide is over when no scroll came for a moment; Safari has no `scrollend` before 26.
    scrolled = setTimeout(() => {
      if (!oneAtATime()) return
      const far = stage.scrollLeft > (stage.scrollWidth - stage.clientWidth) / 2
      settleFront(far ? 'right' : 'left')
    }, 80)
  },
  { passive: true }
)

const nameOf = (id: string | undefined): string =>
  people.find((person) => person.id === id)?.displayName ?? 'Nobody'

function setPerson(device: Device, id: string): void {
  device.person = id
  device.who.value = id
  renderEdge(device)
}

/** The interface signed out: the visitor chooses who to be next. */
function choose(device: Device, returnTo: string): void {
  device.frame = undefined
  device.body.replaceChildren(
    h(
      'div',
      { class: 'chooser' },
      h('h1', null, 'Choose who to act as'),
      h(
        'ul',
        null,
        people.map((person) =>
          h(
            'li',
            null,
            h(
              'button',
              { type: 'button', onClick: () => become(device, person.id, returnTo) },
              avatar(person),
              h('span', null, person.displayName),
              h('span', { class: 'muted small' }, person.title)
            )
          )
        )
      )
    )
  )
}

addEventListener('message', (event: MessageEvent<FromFrame>) => {
  const device = devices.find((each) => each.frame?.contentWindow === event.source)
  if (device === undefined || event.source === null) return
  const message = event.data
  if (message.type === 'hello') void running.then(() => connect(device, event.source as Window))
  else if (message.type === 'url') {
    device.url = message.url
    keep()
  } else if (message.type === 'load') load(device, message.url)
  else if (message.type === 'person') {
    setPerson(device, message.id)
    loading.done()
  } else if (message.type === 'changed') mark(device)
  else if (message.type === 'swipe') bringForward(message.to)
  else if (message.type === 'signed-out') choose(device, message.returnTo)
  else if (message.type === 'file') void showFile(message.name, message.bytes)
})

/** Give a device that says hello its port, its address and its person. */
function connect(device: Device, frame: Window): void {
  if (device.frame?.contentWindow !== frame) return
  const channel = new MessageChannel()
  post({ type: 'device', id: device.id }, [channel.port1])
  const begin: Start = {
    type: 'start',
    url: device.url,
    ahead,
    ...(device.become === undefined ? {} : { principal: device.become }),
  }
  device.become = undefined
  frame.postMessage(begin, { targetOrigin: '*', transfer: [channel.port2] })
}

/** Show a file that the server made. The page cannot save one to the device, so a PDF is drawn and a CSV file is shown as text. */
async function showFile(name: string, bytes: ArrayBuffer): Promise<void> {
  const pages = h('div', { class: 'pdf' }, h('p', { class: 'muted' }, 'Drawing the pages'))
  void dialog({ title: name, body: pages, actions: [{ label: 'Close' }] })
  pages.closest('dialog')?.classList.add('dialog-pdf')
  if (name.endsWith('.csv')) {
    const text = new TextDecoder().decode(bytes)
    pages.replaceChildren(h('pre', { class: 'file-text', tabIndex: 0 }, text))
    return
  }
  try {
    const draw = await pdfDrawer()
    pages.replaceChildren()
    await draw(bytes, pages)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    pages.append(h('p', null, `The server made this file, but this page cannot show it: ${reason}`))
  }
}

let drawer: Promise<DrawPdf> | undefined

/** The PDF renderer, loaded with the first PDF. */
function pdfDrawer(): Promise<DrawPdf> {
  drawer ??= new Promise((resolve, reject) => {
    const script = h('script', { src: new URL('pdf.js', document.baseURI).href })
    script.onload = () =>
      resolve((globalThis as unknown as { coformsDrawPdf: DrawPdf }).coformsDrawPdf)
    script.onerror = () => {
      drawer = undefined
      reject(new Error('pdf.js did not load'))
    }
    document.head.append(script)
  })
  return drawer
}

/** The second screen starts as another person, on the page of the first one. */
function openSecond(): void {
  const [left] = devices
  const other = people.find((person) => person.id !== left.person) ?? people[0]
  become(openDevice('right'), other.id, left.url)
  show('app')
  layout()
  bringForward('right')
}

function closeSecond(): void {
  devices[1]?.root.remove()
  post({ type: 'leave', id: 'right' })
  devices = devices.slice(0, 1)
  front = 'left'
  layout()
  keep()
}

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

/** Show some scenes, one on each screen. */
function arrange(scenes: readonly Scene[]): void {
  if (scenes.length === 1 && devices.length === 2) closeSecond()
  for (const [index, { person, url }] of scenes.entries()) {
    become(devices[index] ?? openDevice('right'), person, url)
  }
  show('app')
  front = 'left'
  layout()
  bringForward('left', false)
}

async function begun(each: Try): Promise<void> {
  const person = people.find(({ id }) => id === first) ?? people[0]
  try {
    const scenes = await each.find({ people, first: person, as: readerOf })
    if (typeof scenes === 'string') return notify(scenes)
    arrange(scenes)
    if (!tried.includes(each.name)) tried.push(each.name)
    // On a phone the strip would take the place of the page it opened.
    if (narrow.matches || tried.length === TRIES.length) triesHidden = true
    renderTries()
    keep()
  } catch (error) {
    notify(`This did not open: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** A name in the address of the page, such as `#build`, opens what the strip would. */
async function openNamed(): Promise<void> {
  const each = TRIES.find(({ name }) => `#${name}` === location.hash)
  if (each !== undefined) await begun(each)
}
addEventListener('hashchange', () => {
  if (started) void openNamed()
})

function hideTries(hidden: boolean): void {
  triesHidden = hidden
  if (!hidden) show('app')
  renderTries()
  keep()
}

/** Three things to try, for a visitor who does not read. */
function renderTries(): void {
  tries.hidden = triesHidden
  const name = nameOf(first).split(' ')[0]
  tries.replaceChildren(
    h(
      'div',
      { class: 'tries-list' },
      TRIES.map((each) =>
        h(
          'button',
          {
            type: 'button',
            class: 'try',
            dataset: { try: each.name, tried: String(tried.includes(each.name)) },
            onClick: () => void begun(each),
          },
          each.label(name)
        )
      )
    ),
    h(
      'button',
      {
        type: 'button',
        class: 'device-button',
        aria: { label: 'Hide the things to try' },
        onClick: () => hideTries(true),
      },
      icon('close')
    )
  )
}

function nextDay(): void {
  ahead += DAY
  post({ type: 'clock', ahead })
  const before = mails[0]
  for (const device of devices) {
    if (device.frame !== undefined) load(device, device.url)
  }
  renderBar()
  // The worker looks for due reminders every second.
  setTimeout(() => {
    const sent = before === undefined ? mails.length : mails.indexOf(before)
    toast(
      sent === 0
        ? 'One day later. Nothing was due.'
        : `One day later. ${sent} ${sent === 1 ? 'message was' : 'messages were'} sent.`,
      sent === 0 ? {} : { action: { label: 'Read', run: () => show('mail') } }
    )
  }, 2_500)
}

const KEEPING: Readonly<Record<Keeping, { readonly short: string; readonly long: string }>> = {
  saving: { short: 'Saving', long: 'The last change is being saved in this browser.' },
  saved: {
    short: 'Saved in this browser',
    long: 'What you do here is saved in this browser and stays there when you reload or close the page. Nobody else sees it. Erasing the data of this site erases it.',
  },
  nowhere: {
    short: 'Not saved here',
    long: 'This browser gives the page no room to save, so what you do here is gone when you reload or close the page.',
  },
  elsewhere: {
    short: 'Not saved, open twice',
    long: 'The demo is open in another tab, and that one is saved. What you do in this tab is gone when you close it.',
  },
}

/** The time in the demo. */
const demoTime = (options: Intl.DateTimeFormatOptions): string =>
  new Date(Date.now() + ahead).toLocaleString(undefined, options)

/** What this page is, where the changes are, and what its clock does. */
async function about(): Promise<void> {
  const row = (term: string, ...text: string[]) => [
    h('dt', null, term),
    text.map((each) => h('dd', null, each)),
  ]
  const answer = await dialog({
    title: 'About this demo',
    body: h(
      'dl',
      { class: 'about' },
      row(
        'What runs',
        'The CoForms server and its PostgreSQL database, inside this page. The museum and its people are invented, and no mail leaves the page.'
      ),
      row(KEEPING[keeping].short, KEEPING[keeping].long),
      row(
        `It is ${demoTime({ weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })} here`,
        'The demo has a clock of its own. It stops when you close the page and goes on where it was, so nothing gets late while you are away. Move it on one day to see what the reminders do.'
      ),
      row(
        `CoForms ${version}`,
        `The demo was made on ${new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}.`
      )
    ),
    actions: [
      { label: 'Start over', value: 'erase', kind: 'danger' },
      { label: 'Move on one day', value: 'day' },
      { label: 'Close', kind: 'primary' },
    ],
  })
  if (answer === 'erase') await startOver()
  if (answer === 'day') nextDay()
}

async function startOver(): Promise<void> {
  const answer = await dialog({
    title: 'Start over?',
    body: 'Every form, submission and message you made here is erased, and the demo starts as it was.',
    actions: [
      { label: 'Keep it', value: 'keep' },
      { label: 'Erase and start over', value: 'erase', kind: 'danger' },
    ],
  })
  if (answer === 'erase') await start({ fresh: true })
}

function show(tab: 'app' | 'mail'): void {
  const moved = stage.hidden && tab === 'app'
  stage.hidden = tab !== 'app'
  tries.hidden = triesHidden || tab !== 'app'
  mailbox.hidden = tab !== 'mail'
  // A hidden stage forgets how far it was scrolled.
  if (moved) bringForward(front, false)
  if (tab === 'mail') renderMail()
  else renderBar()
}

function renderBar(): void {
  appTab.setAttribute('aria-current', stage.hidden ? 'false' : 'page')
  mailTab.setAttribute('aria-current', mailbox.hidden ? 'false' : 'page')
  const unread = mails.filter((mail) => mail.unread === true).length
  badge.hidden = unread === 0
  badge.textContent = String(unread)
  badge.setAttribute('aria-label', `${unread} unread`)
  beside.setAttribute('aria-pressed', String(devices.length === 2))
  day.textContent = demoTime({ weekday: 'short', day: 'numeric', month: 'short' })
  kept.textContent = KEEPING[keeping].short
  state.dataset.keeping = keeping
}

/** Open a message as the person it went to, on their screen when they have one. */
function openMail(mail: Mail, to: DemoPerson, link: string): void {
  mail.unread = false
  const device =
    devices.find((each) => each.person === to.id) ??
    devices.find((each) => each.id === front) ??
    devices[0]
  become(device, to.id, link)
  show('app')
  bringForward(device.id, false)
}

/** The messages, newest first; a press on one opens it as the person it went to. */
function renderMail(): void {
  renderBar()
  if (mailbox.hidden) return
  if (mails.length === 0) {
    mailbox.replaceChildren(
      empty({
        title: 'No mail yet',
        body: 'Send a form or approve one. The message that the next person would get shows here.',
      })
    )
    return
  }
  mailbox.replaceChildren(
    ...mails.map((mail) => {
      const { message } = mail
      const lines = (message.text ?? '').split('\n').filter((line) => line !== 'coforms')
      const linked = lines.find((line) => line.includes(ORIGIN))
      const link = linked?.slice(linked.indexOf(ORIGIN)).trim()
      const to = people.find((person) => person.email === message.to)
      const text = lines
        .filter((line) => line !== linked)
        .join('\n')
        .trim()
      const parts = [
        h('span', { class: 'mail-subject' }, message.subject),
        h(
          'span',
          { class: 'muted small' },
          `To ${to?.displayName ?? message.to}, ${relativeTime(mail.at, Date.now() + ahead)}`
        ),
        h('span', { class: 'mail-text' }, text),
      ]
      const dataset = { unread: String(mail.unread === true) }
      if (link === undefined || to === undefined) {
        return h('div', { class: 'mail', dataset }, parts)
      }
      return h(
        'button',
        { type: 'button', class: 'mail', dataset, onClick: () => openMail(mail, to, link) },
        parts,
        h('span', { class: 'mail-open' }, `Open as ${to.displayName}`, icon('right'))
      )
    })
  )
}

void start()
