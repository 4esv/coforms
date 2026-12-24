// The browser edition: the page around the devices. It downloads PostgreSQL and
// the server, starts them in a worker, and shows one or two devices, each an
// iframe with a person of its own. The Mail tab shows what the server would
// have sent.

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
import type { FromFrame, Start } from './frame.js'
import { ORIGIN } from './origin.js'
import type { DrawPdf } from './pdf.js'
import type { DemoPerson, FromWorker, ToWorker } from './worker.js'

const DAY = 24 * 3_600_000

// @ts-expect-error: the build answers the names and sizes of the files it wrote
import files, { at } from 'virtual:site'

type SiteFile = { readonly name: string; readonly bytes: number; readonly packed: boolean }
const site = files as Record<'server' | 'postgres' | 'data' | 'snapshot', SiteFile>

type Mail = Extract<FromWorker, { type: 'mail' }>

/** One device: a person, an address and the iframe that shows them. */
type Device = {
  readonly id: string
  readonly root: HTMLElement
  readonly who: HTMLSelectElement
  readonly body: HTMLElement
  frame?: HTMLIFrameElement
  url: string
  person?: string
  /** The person to become at the next start. */
  become?: string
}

let worker: Worker | undefined
let people: readonly DemoPerson[] = []
let first = ''
let ahead = 0
let mails: Mail[] = []
let devices: Device[] = []
let unread = 0

const stage = h('div', { class: 'stage' })
const mailbox = h('section', { class: 'mailbox', hidden: true, aria: { label: 'Mail' } })
const clock = h('span', { class: 'clock' })
const badge = h('span', { class: 'count', hidden: true })
const appTab = h('button', { type: 'button', class: 'tab', onClick: () => show('app') }, 'App')
const mailTab = h(
  'button',
  { type: 'button', class: 'tab', onClick: () => show('mail') },
  'Mail ',
  badge
)
const beside = button({
  label: 'Side by side',
  kind: 'quiet',
  onClick: () => (devices.length === 2 ? closeSecond() : openSecond()),
})
const more = button({ label: 'More', kind: 'quiet', icon: 'more', iconOnly: true })
const bar = h(
  'header',
  { class: 'preview-bar', hidden: true },
  h('div', { class: 'preview-tabs' }, appTab, mailTab),
  beside,
  clock,
  menu(more, [
    { label: 'Move on one day', icon: 'clock', onSelect: nextDay },
    { label: 'Start over', kind: 'danger', onSelect: () => void startOver() },
  ])
)
// A press inside a screen goes to its iframe, so the open menu never hears it.
addEventListener('blur', () => {
  if (more.getAttribute('aria-expanded') === 'true') more.click()
})
document.body.append(bar, stage, mailbox)

const post = (message: ToWorker, transfer: Transferable[] = []): void =>
  worker?.postMessage(message, transfer)

/** The parts of the start, with the share of the wait that each one takes. */
const loading = (() => {
  const line = h('p', { class: 'loading-line', attributes: { role: 'status' } }, 'Downloading')
  const meter = h('progress', { max: 1, value: 0, aria: { label: 'Starting CoForms' } })
  const root = h(
    'div',
    { class: 'loading' },
    h(
      'div',
      { class: 'loading-sheets', aria: { hidden: 'true' } },
      ['ply-3', 'ply-2', 'ply-1', 'ply-0'].map((ply) => h('i', { class: ply }))
    ),
    h('h1', null, 'CoForms'),
    line,
    meter,
    h(
      'p',
      { class: 'muted small' },
      'The server and its database run in this page. The people are invented, nothing leaves your device, and closing the page erases it.'
    )
  )
  return {
    root,
    say: (text: string, value: number) => {
      line.textContent = text
      meter.value = value
    },
    fail: (error: string) => {
      line.textContent = 'CoForms could not start in this browser.'
      meter.hidden = true
      root.append(
        h('pre', { class: 'loading-error' }, error),
        button({ label: 'Try again', kind: 'primary', onClick: () => void start() })
      )
    },
  }
})()

/** The downloaded files, kept so that a new start needs no network. */
let held: Promise<Record<keyof typeof site, ArrayBuffer>> | undefined

/** Read one file of the page and say how much has arrived. */
async function download(file: SiteFile, arrived: (bytes: number) => void): Promise<ArrayBuffer> {
  const response = await fetch(new URL(file.name, document.baseURI))
  if (!response.ok) throw new Error(`${file.name}: ${response.status}`)
  const parts: Uint8Array[] = []
  const reader = response.body?.getReader()
  if (reader === undefined) parts.push(new Uint8Array(await response.arrayBuffer()))
  else {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parts.push(value)
      arrived(value.length)
    }
  }
  const bytes = await new Blob(parts as BlobPart[]).arrayBuffer()
  if (!file.packed) return bytes
  // A host that serves only text gets the binary files as base64.
  const text = atob(new TextDecoder().decode(bytes))
  return Uint8Array.from(text, (char) => char.charCodeAt(0)).buffer
}

function downloads(): Promise<Record<keyof typeof site, ArrayBuffer>> {
  const total = Object.values(site).reduce((sum, file) => sum + file.bytes, 0)
  const megabytes = (bytes: number): string => (bytes / 1e6).toFixed(1)
  let done = 0
  const all = Object.entries(site).map(async ([key, file]) => [
    key,
    await download(file, (bytes) => {
      done += bytes
      loading.say(`Downloading, ${megabytes(done)} of ${megabytes(total)} MB`, (done / total) * 0.7)
    }),
  ])
  return Promise.all(all).then((entries) => Object.fromEntries(entries))
}

const STEPS = ['Unpacking PostgreSQL', 'Starting PostgreSQL', 'Starting CoForms']

/** Start the server, and one device on the first person. */
async function start(): Promise<void> {
  worker?.terminate()
  // The history of the demo ends when the page was built, so its clock starts there.
  ahead = (at as number) - Date.now()
  mails = []
  unread = 0
  devices = []
  bar.hidden = true
  mailbox.hidden = true
  loading.root.querySelector('.loading-error')?.remove()
  loading.root.querySelector('button')?.remove()
  stage.hidden = false
  stage.replaceChildren(loading.root)
  try {
    held ??= downloads()
    const parts = await held
    loading.say(STEPS[0], 0.72)
    // A worker from a blob also starts in a sandboxed page, which has no origin.
    const source = URL.createObjectURL(new Blob([parts.server], { type: 'text/javascript' }))
    worker = new Worker(source)
    worker.onerror = (event) => loading.fail(event.message || 'The worker did not start.')
    worker.onmessage = (event: MessageEvent<FromWorker>) => fromWorker(event.data)
    post({
      type: 'boot',
      wasm: parts.postgres,
      data: parts.data,
      snapshot: parts.snapshot,
      ahead,
    })
  } catch (error) {
    held = undefined
    loading.fail(error instanceof Error ? error.message : String(error))
  }
}

function fromWorker(message: FromWorker): void {
  if (message.type === 'progress') {
    loading.say(message.text, 0.75 + 0.08 * STEPS.indexOf(message.text))
  } else if (message.type === 'failed') loading.fail(message.error)
  else if (message.type === 'mail') {
    mails.unshift(message)
    if (mailbox.hidden) unread += 1
    renderMail()
  } else if (message.type === 'ready') {
    people = message.people
    first = message.start
    stage.replaceChildren()
    bar.hidden = false
    openDevice('left', first)
    renderBar()
  }
}

/** Open a device for a person, or for nobody yet. */
function openDevice(id: string, person: string, url = '/'): Device {
  const who = h(
    'select',
    { aria: { label: 'Act as' }, onChange: () => become(device, who.value) },
    people.map((each) =>
      h(
        'option',
        { value: each.id },
        each.title === undefined ? each.displayName : `${each.displayName}, ${each.title}`
      )
    )
  )
  const body = h('div', { class: 'device-body' })
  const iconButton = (name: 'left' | 'close', label: string, run: () => void) =>
    h(
      'button',
      { type: 'button', class: 'device-button', aria: { label }, onClick: run },
      icon(name)
    )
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
    body
  )
  const device: Device = { id, root, who, body, url }
  devices.push(device)
  stage.append(root)
  become(device, person, url)
  return device
}

/** Load a device again as a person, on the first page or on a given one. */
function become(device: Device, person: string, url = '/'): void {
  device.become = person
  setPerson(device, person)
  load(device, url)
}

/** Start the interface of a device at an address. */
function load(device: Device, url: string): void {
  device.url = url
  // A new element each time, so the page's own history stays as it was.
  const frame = h('iframe', {
    title: `CoForms as ${nameOf(device.person)}`,
    src: new URL('app.html', document.baseURI).href,
  })
  device.frame = frame
  device.body.replaceChildren(frame)
}

const nameOf = (id: string | undefined): string =>
  people.find((person) => person.id === id)?.displayName ?? 'Nobody'

function setPerson(device: Device, id: string): void {
  device.person = id
  device.who.value = id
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
  if (message.type === 'hello') {
    const channel = new MessageChannel()
    post({ type: 'device', id: device.id }, [channel.port1])
    const begin: Start = {
      type: 'start',
      url: device.url,
      ahead,
      ...(device.become === undefined ? {} : { principal: device.become }),
    }
    device.become = undefined
    event.source.postMessage(begin, { targetOrigin: '*', transfer: [channel.port2] })
  } else if (message.type === 'url') device.url = message.url
  else if (message.type === 'load') load(device, message.url)
  else if (message.type === 'person') setPerson(device, message.id)
  else if (message.type === 'signed-out') choose(device, message.returnTo)
  else if (message.type === 'file') void showFile(message.name, message.bytes)
})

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
  openDevice('right', other.id, left.url)
  show('app')
  renderBar()
}

function closeSecond(): void {
  devices[1]?.root.remove()
  post({ type: 'leave', id: 'right' })
  devices = devices.slice(0, 1)
  renderBar()
}

function nextDay(): void {
  ahead += DAY
  post({ type: 'clock', ahead })
  const before = mails.length
  for (const device of devices) {
    if (device.frame !== undefined) load(device, device.url)
  }
  renderBar()
  // The worker looks for due reminders every second.
  setTimeout(() => {
    const sent = mails.length - before
    toast(
      sent === 0
        ? 'One day later. Nothing was due.'
        : `One day later. ${sent} ${sent === 1 ? 'reminder was' : 'reminders were'} sent.`,
      sent === 0 ? {} : { action: { label: 'Read', run: () => show('mail') } }
    )
  }, 2_500)
}

async function startOver(): Promise<void> {
  const answer = await dialog({
    title: 'Start over?',
    body: 'Every flow, submission and message you made here is erased, and the demo starts as it was.',
    actions: [
      { label: 'Keep it', value: 'keep' },
      { label: 'Erase and start over', value: 'erase', kind: 'danger' },
    ],
  })
  if (answer === 'erase') await start()
}

function show(tab: 'app' | 'mail'): void {
  stage.hidden = tab !== 'app'
  mailbox.hidden = tab !== 'mail'
  if (tab === 'mail') unread = 0
  renderBar()
  if (tab === 'mail') renderMail()
}

function renderBar(): void {
  appTab.setAttribute('aria-current', stage.hidden ? 'false' : 'page')
  mailTab.setAttribute('aria-current', mailbox.hidden ? 'false' : 'page')
  badge.hidden = unread === 0
  badge.textContent = String(unread)
  beside.setAttribute('aria-pressed', String(devices.length === 2))
  stage.dataset.count = String(devices.length)
  clock.textContent = new Date(Date.now() + ahead).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
}

/** The messages, newest first; a link in one opens as the person it went to. */
function renderMail(): void {
  renderBar()
  if (mailbox.hidden) return
  if (mails.length === 0) {
    mailbox.replaceChildren(
      empty({
        title: 'No mail yet',
        body: 'When a task reaches someone, the message they would get shows here.',
      })
    )
    return
  }
  mailbox.replaceChildren(
    ...mails.map(({ at, message }) => {
      const lines = (message.text ?? '').split('\n').filter((line) => line !== 'coforms')
      const linked = lines.find((line) => line.includes(ORIGIN))
      const link = linked?.slice(linked.indexOf(ORIGIN))
      const to = people.find((person) => person.email === message.to)
      return h(
        'article',
        { class: 'mail' },
        h('h2', null, message.subject),
        h(
          'p',
          { class: 'muted small' },
          `To ${to?.displayName ?? message.to}, ${relativeTime(at, Date.now() + ahead)}`
        ),
        h(
          'p',
          { class: 'mail-text' },
          lines
            .filter((line) => line !== linked)
            .join('\n')
            .trim()
        ),
        link === undefined || to === undefined
          ? null
          : button({
              label: `Open as ${to.displayName}`,
              onClick: () => {
                show('app')
                become(devices[0], to.id, link)
              },
            })
      )
    })
  )
}

void start()
