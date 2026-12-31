// The browser edition: the CoForms server in a Web Worker. It is the server of
// a real installation (server/http.ts, server/worker.ts, the migrations and the
// demo directory) on PGlite, with no network: the page opens a port for each
// device and bridge.ts answers it. The build replaces the Node modules at the
// edges (tools/preview/build.mjs).

// @ts-expect-error: the build answers the files that the server reads from its folder
import embedded from 'virtual:files'
// @ts-expect-error: the build answers the rule sandbox and its WebAssembly
import { loadSandbox, wasm as sandboxWasm } from 'virtual:rules'
import { MemoryFS, PGlite } from '@electric-sql/pglite'
import type { Pool } from 'pg'
import { authorize } from '../../engine/authorize.js'
import { appendAdministratorGrants } from '../../server/bootstrap.js'
import { type Config, defaultConfig } from '../../server/config.js'
import { createPool, grantsOfPrincipal, runMigrations } from '../../server/db.js'
import { seedOrganization } from '../../server/demo/organization.js'
import {
  addressOf,
  MAIN_PEOPLE,
  ORGANIZATION,
  PEOPLE,
  STEWARD,
  TEAMS,
} from '../../server/demo/people.js'
import { claimStore, listDirectoryUsers, useDirectoryPool } from '../../server/directory.js'
import { createApp } from '../../server/http.js'
import { createHub, followLog } from '../../server/realtime.js'
import { syncDirectory } from '../../server/sync.js'
import { startWorker } from '../../server/worker.js'
import { type Jar, serveDevice } from './bridge.js'
import { ORIGIN } from './origin.js'
import { type FileSystem, pack, readTree, type Tree, writeTree } from './pack.js'
import {
  changedSince,
  forget,
  nextTransaction,
  type Opened,
  openSaved,
  openSnapshot,
  openStorage,
  type PageState,
  readRecord,
  Saver,
  startedFrom,
  TakenOver,
  unsentEdits,
  unusable,
} from './saved.js'
import { createHash } from './shims/crypto.js'
import { keepFonts } from './shims/fonts.js'
import { type Message, onMessage } from './shims/nodemailer.js'
import { atRest, type Engine, onWrite, setEngine } from './shims/pg.js'

/** One person that the visitor can be. */
export type DemoPerson = {
  readonly id: string
  readonly displayName: string
  readonly email: string
  readonly title?: string
  /** What the people whose work shows the product first do in it. */
  readonly does?: string
  readonly part: Part
}

/** What somebody mostly does in the workspace. */
export type Part = 'requests' | 'approves' | 'administers'

/**
 * The files that the worker starts from. `snapshot` is not read when a saved
 * database opens, and the worker asks for `fonts` with the first PDF; an empty
 * answer says that they did not come.
 */
export type FilePart = 'postgres' | 'data' | 'snapshot' | 'fonts'

/** Where the changes of the visitor are. */
export type Keeping =
  /** The browser gives this page no storage, or it is full. */
  | 'nowhere'
  | 'saving'
  | 'saved'
  /** Another tab opened the saved database after this one and saves it now. */
  | 'elsewhere'

/** What the page asks. A device comes with its port. */
export type ToWorker =
  | {
      readonly type: 'boot'
      readonly build: string
      /** The versions in the `pg_control` of this build's snapshot (saved.ts). */
      readonly control: string
      /** The key of the file with this build's snapshot, which holds a digest of it. */
      readonly examples: string
      /** When the snapshot was made: the history of the demo ends there. */
      readonly at: number
      /** How far the page set the clock ahead already, when its first screen shows before the server. */
      readonly ahead?: number
      /** Open the snapshot also when there is a saved database. */
      readonly fresh?: boolean
      /** Make the demo database and answer it (the build). */
      readonly initdb?: ArrayBuffer
    }
  /** One file of the site, compressed with gzip, when it arrives. */
  | { readonly type: 'part'; readonly name: FilePart; readonly bytes: ArrayBuffer }
  | { readonly type: 'device'; readonly id: string }
  /** The screen is closed: nobody is present on it any more. */
  | { readonly type: 'leave'; readonly id: string }
  /** Send the latest email again, for the outbox of a new workspace (the build). */
  | { readonly type: 'history'; readonly count: number }
  | { readonly type: 'clock'; readonly ahead: number }
  /** Keep this beside the database; `now` when the page may close. */
  | { readonly type: 'keep'; readonly page: PageState; readonly now?: boolean }

/** What the server tells the page. */
export type FromWorker =
  /** The script runs: a policy of the page did not stop the worker. */
  | { readonly type: 'awake' }
  | { readonly type: 'progress'; readonly text: string }
  | {
      readonly type: 'ready'
      readonly people: readonly DemoPerson[]
      /** The person that the page starts as: the administrator, who can open every page. */
      readonly start: string
      /** How far the clock of the demo is ahead of the device's; it is behind when negative. */
      readonly ahead: number
      /** What the page kept, when a saved database opened, and the build that saved it. */
      readonly saved?: {
        readonly build: string
        readonly page: PageState | undefined
        /** It keeps the work of the visitor, on the examples of an earlier build. */
        readonly earlier: boolean
      }
    }
  | { readonly type: 'keeping'; readonly state: Keeping }
  /** The saved database does not open in this build; the page starts again without it. */
  | { readonly type: 'unusable'; readonly reason: string }
  /** The visitor changed nothing in the saved database, and this build has newer examples. */
  | { readonly type: 'untouched' }
  /** The first PDF is asked for: the page sends the part `fonts`. */
  | { readonly type: 'fonts' }
  | { readonly type: 'mail'; readonly at: number; readonly message: Message }
  /** When each email that `history` sent again went out first, in the order of the messages. */
  | { readonly type: 'history'; readonly at: readonly number[] }
  | {
      readonly type: 'dumped'
      readonly at: number
      readonly control: string
      readonly organization: string
      readonly snapshot: ArrayBuffer
    }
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
  // As the demo of deploy/compose.demo.yaml has it.
  organization: ORGANIZATION,
  timeZone: 'America/New_York',
  identity: { ...defaultConfig.identity, provider: 'demo' },
  session: { ...defaultConfig.session, idleMinutes: 500_000, absoluteHours: 9_000 },
  mail: { smtpUrl: 'smtp://preview', from: 'no-reply@example.org' },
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

const inflate = (bytes: ArrayBuffer): Response =>
  new Response(
    // SAFETY: the DOM types name the two ends of a gzip stream differently.
    new Blob([bytes])
      .stream()
      .pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array>)
  )

const progress = (text: string): void => scope.postMessage({ type: 'progress', text })

/** The files of the site, each a promise until the page sends it. */
const arrive = new Map<FilePart, (bytes: ArrayBuffer) => void>()
const part = (name: FilePart): Promise<ArrayBuffer> =>
  new Promise((resolve) => arrive.set(name, resolve))
const parts = { postgres: part('postgres'), data: part('data'), snapshot: part('snapshot') }

/** Ask for the fonts of a PDF once; one that has to go without them asks again next time. */
let fonts: Promise<boolean> | undefined
async function bringFonts(): Promise<void> {
  fonts ??= (async () => {
    const coming = part('fonts')
    scope.postMessage({ type: 'fonts' })
    const bytes = await coming
    if (bytes.byteLength === 0) return false
    keepFonts(await inflate(bytes).json())
    return true
  })().catch(() => false)
  if (!(await fonts)) fonts = undefined
}

type Serve = (port: MessagePort, jar: Jar) => () => void
let ready: (serve: Serve) => void
const booted = new Promise<Serve>((resolve) => {
  ready = resolve
})
const devices = new Map<string, { readonly jar: Jar; readonly leave: () => void }>()

/** A database in memory that starts from the files of a tree. */
class TreeFs extends MemoryFS {
  readonly #tree: Promise<Tree>
  /** When the files were in place. */
  loaded = 0

  constructor(tree: Promise<Tree>) {
    super()
    this.#tree = tree
  }

  override async initialSyncFs(): Promise<void> {
    writeTree(this.pg.Module.FS, PGlite.paths.PGDATA, await this.#tree)
    this.loaded = Date.now()
  }
}

/** The versions in `pg_control`, after the 8 bytes that name the installation. */
const controlOf = (tree: Tree): string =>
  Array.from((tree.get('/global/pg_control') ?? new Uint8Array()).subarray(8, 16)).join('.')

/** The migrations of this build, each with the digest of its text. */
const migrations = Object.fromEntries(
  Object.entries(embedded as Readonly<Record<string, string>>)
    .filter(([path]) => path.endsWith('.sql'))
    .map(([path, text]) => [
      path.slice(path.lastIndexOf('/') + 1),
      String(createHash('sha256').update(text).digest('hex')).slice(0, 16),
    ])
)

/** A saved database that this build cannot open. */
class Unusable extends Error {}

/** A saved database that holds the examples of an earlier build and no work of the visitor. */
class Untouched extends Error {}

type Boot = ToWorker & { type: 'boot' }

/** Find the database to start from: the saved one, or the snapshot of the build. */
async function open(message: Boot, storage: IDBDatabase | undefined): Promise<Opened> {
  if (storage !== undefined && message.fresh !== true) {
    const record = await readRecord(storage).catch(() => undefined)
    if (record !== undefined) {
      const reason = unusable(record, { control: message.control, migrations })
      if (reason !== undefined) throw new Unusable(reason)
      // The demo's time stood still while the page was closed.
      ahead = record.demoTime - RealDate.now()
      return openSaved(storage, record).catch((error) => {
        throw new Unusable(String(error))
      })
    }
  }
  if (storage !== undefined && message.fresh === true) await forget(storage).catch(() => {})
  return openSnapshot(await parts.snapshot)
}

async function boot(message: Boot): Promise<void> {
  ahead = message.ahead ?? message.at - RealDate.now()
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot unpack the server.')
  }
  const making = message.initdb !== undefined
  const storage = making ? undefined : await openStorage()
  const engine = parts.postgres
    .then((bytes) => inflate(bytes).arrayBuffer())
    .then((bytes) => WebAssembly.compile(bytes))
  // The files and the rules need no database, so they do not wait for it.
  const rules = sandbox()
  const opened = making ? undefined : await open(message, storage)
  progress('Starting PostgreSQL')
  const fs = opened === undefined ? undefined : new TreeFs(Promise.resolve(opened.tree))
  const record = opened?.record
  // Only the first start of another build asks, and before its migrations write anything.
  const earlier =
    record !== undefined &&
    record.build !== message.build &&
    !startedFrom(opened?.base ?? new ArrayBuffer(0), message.examples)
  // PostgreSQL writes in these files as soon as it runs.
  const saved = opened && nextTransaction(opened.tree)
  const start = async (): Promise<Pool> => {
    const database = await PGlite.create({
      pgliteWasmModule: await engine,
      initdbWasmModule: await WebAssembly.compile(message.initdb ?? NOTHING),
      fsBundle: await inflate(await parts.data).blob(),
      ...(fs === undefined ? {} : { fs }),
    })
    setEngine(database as unknown as Engine)
    progress('Starting CoForms')
    const pool = createPool('')
    if (earlier && !unsentEdits(record.page)) {
      const ask = (text: string, values: readonly unknown[] = []) => pool.query(text, [...values])
      if (!(await changedSince(ask, opened?.start, saved))) throw new Untouched()
    }
    await runMigrations(pool)
    return pool
  }
  const pool = await start().catch((error) => {
    if (error instanceof Untouched) throw error
    // A saved database that PostgreSQL or a migration refuses must not lock the visitor out.
    if (record !== undefined) throw new Unusable(String(error))
    throw error
  })
  await rules
  useDirectoryPool(config, pool)
  if (making) {
    await claimStore(pool, config)
    await seedOrganization(config, pool)
    // As `coforms seed demo` does: name everyone before the first page, so mail reaches them.
    await syncDirectory(pool, config, Date.now())
    // As `coforms init` does for its first administrator, so somebody may make a new flow.
    await appendAdministratorGrants(pool, await administrator(pool))
    await dump()
  } else if (storage !== undefined && opened !== undefined && fs !== undefined) {
    keep(new Saver(storage, opened, fs.loaded), message)
  } else scope.postMessage({ type: 'keeping', state: 'nowhere' })

  const hub = createHub()
  const app = createApp(config, pool, hub)
  await followLog(hub, pool)
  onMessage((mail) => scope.postMessage({ type: 'mail', at: Date.now(), message: mail }))
  startWorker(config)
  const pages = {
    fetch: async (request: Request): Promise<Response> => {
      if (new URL(request.url).pathname.endsWith('/pdf')) await bringFonts()
      return app.fetch(request)
    },
  }
  ready((port, jar) => serveDevice(port, jar, pages, hub, ORIGIN))
  const people = (await listDirectoryUsers(config)).map(({ id, displayName, email, title }) => {
    const does = DOES.get(email)
    const part = PARTS.get(email) ?? 'requests'
    return { id, displayName, email, title, part, ...(does === undefined ? {} : { does }) }
  })
  // The main people stand first, in the order of a request through the university.
  const order = [...DOES.keys()]
  const place = (email: string): number => (DOES.has(email) ? order.indexOf(email) : order.length)
  people.sort((a, b) => place(a.email) - place(b.email))
  scope.postMessage({
    type: 'ready',
    start: await administrator(pool),
    people,
    ahead,
    ...(record === undefined ? {} : { saved: { build: record.build, page: record.page, earlier } }),
  })
}

/** Load the sandbox of the TypeScript rules (#296). */
async function sandbox(): Promise<void> {
  if (loadSandbox === undefined) return
  const packed = Uint8Array.from(atob(sandboxWasm), (char) => char.charCodeAt(0))
  await loadSandbox(new Uint8Array(await inflate(packed.buffer).arrayBuffer()))
}

/** The files of the database after a checkpoint, so none waits in PostgreSQL's memory. */
const files = (engine: Engine): FileSystem => (engine as unknown as PGlite).Module.FS

/** Answer the database as the snapshot of the build. */
async function dump(): Promise<void> {
  const tree = await atRest(async (engine) => {
    // Whole tables without the room that the history left in them, and small statistics:
    // both are a part of the download.
    await engine.exec('vacuum full', { parsers: {} })
    await engine.exec('set default_statistics_target = 20', { parsers: {} })
    await engine.exec('vacuum analyze', { parsers: {} })
    // The history of the log is not needed: a new file of it, and nothing before it.
    await engine.exec('select pg_switch_wal()', { parsers: {} })
    await engine.exec('checkpoint', { parsers: {} })
    const [{ rows }] = await engine.exec('select pg_walfile_name(pg_current_wal_lsn()) as name', {
      parsers: {},
    })
    const { tree } = readTree(files(engine), PGlite.paths.PGDATA)
    for (const path of tree.keys()) {
      if (/^\/pg_wal\/[0-9A-F]{24}$/.test(path) && !path.endsWith(String(rows[0].name))) {
        tree.delete(path)
      }
      // Nobody makes another database here, so the two templates for one stay behind.
      if (/^\/base\/[14](\/|$)/.test(path)) tree.delete(path)
    }
    // A save writes the pages that changed, whole and at once, so PostgreSQL
    // need not log each one whole, nor turn an old file of the log into a new one.
    const settings = '\nfull_page_writes = off\nwal_recycle = off\nwal_init_zero = off\n'
    const conf = new TextDecoder().decode(tree.get('/postgresql.conf') as Uint8Array)
    tree.set('/postgresql.conf', new TextEncoder().encode(conf + settings))
    return tree
  })
  const snapshot = pack(tree).buffer
  scope.postMessage(
    {
      type: 'dumped',
      at: Date.now(),
      control: controlOf(tree),
      organization: ORGANIZATION,
      snapshot,
    },
    [snapshot]
  )
}

/**
 * The latest email, as the worker of the server writes it: the seed
 * records it as not sent, so it goes out once more here, in the build.
 */
async function sendAgain(count: number): Promise<void> {
  const pool = createPool('')
  const { rows } = await pool.query<{ id: string }>(
    `update outbox set status = 'queued', attempts = 0, next_attempt_at = 0
     where id in (
       select id from outbox where status = 'suppressed' and effect not like 'connector:%'
       order by created_at desc limit $1
     )
     returning id`,
    [count]
  )
  const ids = rows.map((row) => row.id)
  for (;;) {
    const open = await pool.query(
      "select 1 from outbox where id = any($1::text[]) and status in ('queued', 'sending') limit 1",
      [ids]
    )
    if (open.rows.length === 0) break
    await new Promise((again) => setTimeout(again, 200))
  }
  const sent = await pool.query<{ created_at: string }>(
    `select created_at from outbox where id = any($1::text[]) and status = 'sent'
     order by created_at, seq, id`,
    [ids]
  )
  scope.postMessage({ type: 'history', at: sent.rows.map((row) => Number(row.created_at)) })
}

/** How long the database rests before a save, and the longest that a busy one waits. */
const REST_MS = 500
const BUSY_MS = 3_000

/** Save now, when the page may close. */
let saveNow: () => void = () => {}
let page: PageState | undefined

/** Save the database after each write, and what the page asks to keep. */
function keep(saver: Saver, { build, control }: Boot): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let since = 0
  let running: Promise<void> | undefined
  let stopped = false
  let shown: Keeping | undefined
  const say = (state: Keeping): void => {
    if (state !== shown) scope.postMessage({ type: 'keeping', state })
    shown = state
  }
  const save = async (): Promise<void> => {
    try {
      const changes = await atRest(async (engine) => {
        await engine.exec('checkpoint', { parsers: {} })
        return saver.read(files(engine), PGlite.paths.PGDATA)
      })
      await saver.write(changes, { build, control, migrations }, Date.now(), page)
      if (timer === undefined) say('saved')
    } catch (error) {
      stopped = true
      if (!(error instanceof TakenOver)) console.warn('the save failed', error)
      say(error instanceof TakenOver ? 'elsewhere' : 'nowhere')
    }
  }
  saveNow = () => {
    clearTimeout(timer)
    timer = undefined
    if (stopped) return
    const before = running ?? Promise.resolve()
    running = before.then(save)
  }
  const soon = (): void => {
    if (stopped) return
    say('saving')
    if (timer === undefined) since = RealDate.now()
    else clearTimeout(timer)
    const wait = Math.max(0, Math.min(REST_MS, since + BUSY_MS - RealDate.now()))
    timer = setTimeout(saveNow, wait)
  }
  onWrite(soon)
  onKeep = soon
  void saver.claim().then(soon, () => {
    stopped = true
    say('nowhere')
  })
}

/** The page has something new to keep. */
let onKeep: () => void = () => {}

/** What each main person does, by address (server/demo/people.ts). */
const DOES = new Map(
  MAIN_PEOPLE.flatMap(({ key, does }) => {
    const person = PEOPLE.find((each) => each.key === key)
    return person === undefined ? [] : [[addressOf(person), does] as const]
  })
)

/** Who runs the platform, and who has a step of some form: the teams that a form assigns. */
const APPROVERS: ReadonlySet<string> = new Set(Object.values(TEAMS).flat())
const PARTS = new Map(
  PEOPLE.map((person): readonly [string, Part] => [
    addressOf(person),
    person.key === STEWARD ? 'administers' : APPROVERS.has(person.key) ? 'approves' : 'requests',
  ])
)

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
  if (message.type === 'part') arrive.get(message.name)?.(message.bytes)
  else if (message.type === 'boot') {
    boot(message).catch((error: unknown) => {
      if (error instanceof Unusable) {
        scope.postMessage({ type: 'unusable', reason: error.message })
        return
      }
      if (error instanceof Untouched) {
        scope.postMessage({ type: 'untouched' })
        return
      }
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
  } else if (message.type === 'history') void sendAgain(message.count)
  else if (message.type === 'leave') devices.get(message.id)?.leave()
  else if (message.type === 'keep') {
    page = message.page
    if (message.now === true) saveNow()
    else onKeep()
  } else {
    ahead = message.ahead
    onKeep()
  }
}
scope.postMessage({ type: 'awake' })
