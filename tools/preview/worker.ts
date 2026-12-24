// The browser edition: the CoForms server in a Web Worker. It is the server of
// a real installation (server/http.ts, server/worker.ts, the migrations and the
// demo directory) on PGlite, with no network: the page opens a port for each
// device and bridge.ts answers it. The build replaces the Node modules at the
// edges (tools/preview/build.mjs).

// @ts-expect-error: the build answers the rule sandbox and its WebAssembly
import { loadSandbox, wasm as sandboxWasm } from 'virtual:rules'
import { PGlite } from '@electric-sql/pglite'
import type { Pool } from 'pg'
import { authorize } from '../../engine/authorize.js'
import { appendAdministratorGrants } from '../../server/bootstrap.js'
import { type Config, defaultConfig } from '../../server/config.js'
import { createPool, grantsOfPrincipal, runMigrations } from '../../server/db.js'
import { seedOrganization } from '../../server/demo/organization.js'
import { claimStore, listDirectoryUsers, useDirectoryPool } from '../../server/directory.js'
import { createApp } from '../../server/http.js'
import { createHub, followLog } from '../../server/realtime.js'
import { syncDirectory } from '../../server/sync.js'
import { startWorker } from '../../server/worker.js'
import { type Jar, serveDevice } from './bridge.js'
import { ORIGIN } from './origin.js'
import { type Message, onMessage } from './shims/nodemailer.js'
import { type Engine, setEngine } from './shims/pg.js'

/** One person that the visitor can be. */
export type DemoPerson = {
  readonly id: string
  readonly displayName: string
  readonly email: string
  readonly title?: string
}

/** What the page asks. A device comes with its port. */
export type ToWorker =
  | {
      readonly type: 'boot'
      /** PostgreSQL and its files, compressed with gzip. */
      readonly wasm: ArrayBuffer
      readonly data: ArrayBuffer
      /** The database with the demo organization; without one, `initdb` makes it and answers it. */
      readonly snapshot?: ArrayBuffer
      readonly initdb?: ArrayBuffer
      /** How far the clock of the demo is ahead of the device's, in milliseconds; it may be behind. */
      readonly ahead: number
    }
  | { readonly type: 'device'; readonly id: string }
  /** The screen is closed: nobody is present on it any more. */
  | { readonly type: 'leave'; readonly id: string }
  | { readonly type: 'clock'; readonly ahead: number }

/** What the server tells the page. */
export type FromWorker =
  | { readonly type: 'progress'; readonly text: string }
  | {
      readonly type: 'ready'
      readonly people: readonly DemoPerson[]
      /** The administrator, who can do the most: the page starts as this person. */
      readonly start: string
    }
  | { readonly type: 'mail'; readonly at: number; readonly message: Message }
  | { readonly type: 'dumped'; readonly at: number; readonly snapshot: ArrayBuffer }
  | { readonly type: 'failed'; readonly error: string }

type Scope = {
  postMessage(message: FromWorker, transfer?: Transferable[]): void
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null
}
// SAFETY: this module only runs as the entry of a dedicated worker.
const scope = globalThis as unknown as Scope

/** The demo never signs a person out by itself, also when its clock moves on. */
const config: Config = {
  ...defaultConfig,
  publicUrl: ORIGIN,
  identity: { ...defaultConfig.identity, provider: 'demo' },
  session: { ...defaultConfig.session, idleMinutes: 500_000, absoluteHours: 9_000 },
  mail: { smtpUrl: 'smtp://preview', from: 'coforms@preview' },
}

const RealDate = Date
let ahead = 0

/** The clock of the demo: it starts when the history of the demo ends, and the visitor moves it on. */
class DemoDate extends RealDate {
  constructor(...parts: [] | [number | string | Date]) {
    if (parts.length === 0) super(RealDate.now() + ahead)
    else super(...parts)
  }
  static override now(): number {
    return RealDate.now() + ahead
  }
}
globalThis.Date = DemoDate as DateConstructor

/** A module that does nothing: a database from a snapshot runs no initdb. */
const NOTHING = Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0)

const inflate = (bytes: ArrayBuffer): ReadableStream<Uint8Array> =>
  // SAFETY: the DOM types name the two ends of a gzip stream differently.
  new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array>)

const progress = (text: string): void => scope.postMessage({ type: 'progress', text })

type Serve = (port: MessagePort, jar: Jar) => () => void
let ready: (serve: Serve) => void
const booted = new Promise<Serve>((resolve) => {
  ready = resolve
})
const devices = new Map<string, { readonly jar: Jar; readonly leave: () => void }>()

async function boot(message: ToWorker & { type: 'boot' }): Promise<void> {
  ahead = message.ahead
  progress('Unpacking PostgreSQL')
  const [pgliteWasmModule, initdbWasmModule, fsBundle, loadDataDir] = await Promise.all([
    new Response(inflate(message.wasm)).arrayBuffer().then((bytes) => WebAssembly.compile(bytes)),
    WebAssembly.compile(message.initdb ?? NOTHING),
    new Response(inflate(message.data)).blob(),
    message.snapshot === undefined ? undefined : new Response(inflate(message.snapshot)).blob(),
  ])
  progress('Starting PostgreSQL')
  const database = await PGlite.create({
    pgliteWasmModule,
    initdbWasmModule,
    fsBundle,
    ...(loadDataDir === undefined ? {} : { loadDataDir }),
  })
  setEngine(database as unknown as Engine)

  progress('Starting CoForms')
  if (loadSandbox !== undefined) {
    const packed = Uint8Array.from(atob(sandboxWasm), (char) => char.charCodeAt(0))
    await loadSandbox(new Uint8Array(await new Response(inflate(packed.buffer)).arrayBuffer()))
  }
  const pool = createPool('')
  await runMigrations(pool)
  useDirectoryPool(config, pool)
  if (message.snapshot === undefined) {
    await claimStore(pool, config)
    await seedOrganization(config, pool)
    // As `coforms seed demo` does: name everyone before the first page, so mail reaches them.
    await syncDirectory(pool, config, Date.now())
    // As `coforms init` does for its first administrator, so somebody may make a new flow.
    await appendAdministratorGrants(pool, await administrator(pool))
    const snapshot = await (await database.dumpDataDir('none')).arrayBuffer()
    scope.postMessage({ type: 'dumped', at: Date.now(), snapshot }, [snapshot])
  }

  const hub = createHub()
  const app = createApp(config, pool, hub)
  await followLog(hub, pool)
  onMessage((mail) => scope.postMessage({ type: 'mail', at: Date.now(), message: mail }))
  startWorker(config)
  ready((port, jar) => serveDevice(port, jar, app, hub, ORIGIN))
  const people = await listDirectoryUsers(config)
  scope.postMessage({
    type: 'ready',
    start: await administrator(pool),
    people: people.map(({ id, displayName, email, title }) => ({ id, displayName, email, title })),
  })
}

/** The person who holds the grants of the demo organization. */
async function administrator(pool: Pool): Promise<string> {
  const people = await listDirectoryUsers(config)
  for (const { id } of people) {
    if (authorize(await grantsOfPrincipal(pool, id), 'org.grants', 'org')) return id
  }
  return people[0].id
}

scope.onmessage = (event) => {
  const message = event.data
  if (message.type === 'boot') {
    boot(message).catch((error: unknown) => {
      const text = error instanceof Error ? (error.stack ?? error.message) : String(error)
      scope.postMessage({ type: 'failed', error: text })
    })
  } else if (message.type === 'device') {
    void booted.then((serve) => {
      const before = devices.get(message.id)
      before?.leave()
      const jar: Jar = before?.jar ?? new Map()
      devices.set(message.id, { jar, leave: serve(event.ports[0], jar) })
    })
  } else if (message.type === 'leave') devices.get(message.id)?.leave()
  else ahead = message.ahead
}
