// The browser edition runs the server on PGlite (PostgreSQL in WebAssembly),
// so this module stands in for `pg` in the bundle: a Pool with connect, query
// and release over one PGlite session. There is one session, so a transaction
// holds the gate from `begin` to `commit` or `rollback`, and every statement of
// another client waits behind it. LISTEN and NOTIFY work as they do on a server.

/** The part of a PGlite result that the pool reads. */
type EngineResult = {
  readonly rows: Record<string, unknown>[]
  readonly affectedRows?: number
  readonly fields: { readonly name: string; readonly dataTypeID: number }[]
}

type QueryOptions = { readonly parsers: Record<number, (value: string) => unknown> }

/** The part of PGlite that the pool uses. */
export type Engine = {
  query(text: string, values: unknown[], options: QueryOptions): Promise<EngineResult>
  exec(text: string, options: QueryOptions): Promise<EngineResult[]>
  onNotification(listener: (channel: string, payload: string) => void): unknown
}

export type QueryResult = {
  readonly rows: Record<string, unknown>[]
  readonly rowCount: number
  readonly fields: EngineResult['fields']
}

type Listener = (message: { readonly channel: string; readonly payload: string }) => void

let engine: Engine | undefined
const listeners = new Set<Listener>()

/** Give the pool the PGlite instance that every client shares. */
export function setEngine(next: Engine): void {
  engine = next
  next.onNotification((channel, payload) => {
    for (const listener of [...listeners]) listener({ channel, payload })
  })
}

let wrote: () => void = () => {}

/** Say when a statement changed the database. */
export function onWrite(next: () => void): void {
  wrote = next
}

/** Run something that needs the database at rest: no transaction is open and no statement runs. */
export async function atRest<T>(run: (engine: Engine) => Promise<T>): Promise<T> {
  const release = await hold()
  try {
    if (engine === undefined) throw new Error('preview: the database is not open')
    return await run(engine)
  } finally {
    release()
  }
}

/** `pg` answers bigint and numeric as text, and the server converts them itself. */
const options: QueryOptions = { parsers: { 20: (value) => value, 1700: (value) => value } }

/** One parameter as `pg` sends it: an object as JSON, everything else as text; an array stays one. */
function prepared(value: unknown): unknown {
  if (value === undefined || value === null) return null
  if (Array.isArray(value) || value instanceof Uint8Array) return value
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

/** The queue of statements and transactions on the one session. */
let tail: Promise<unknown> = Promise.resolve()

/** Wait for every earlier holder, then hold the session until the answer is called. */
async function hold(): Promise<() => void> {
  const before = tail
  let release: () => void = () => {}
  tail = new Promise<void>((resolve) => {
    release = resolve
  })
  await before
  return release
}

async function run(text: string, values?: readonly unknown[]): Promise<QueryResult> {
  if (engine === undefined) throw new Error('preview: the database is not open')
  const result =
    values === undefined || values.length === 0
      ? (await engine.exec(text, options)).at(-1)
      : await engine.query(text, values.map(prepared), options)
  if ((result?.affectedRows ?? 0) > 0 || /^\s*(create|alter|drop)\b/i.test(text)) wrote()
  const rows = result?.rows ?? []
  // PGlite counts the rows a write touched and `pg` also counts the rows a read answered.
  const rowCount = rows.length > 0 ? rows.length : (result?.affectedRows ?? 0)
  return { rows, rowCount, fields: result?.fields ?? [] }
}

/** One client of the pool, with a transaction of its own. */
export class PoolClient {
  #release: (() => void) | undefined
  readonly #listeners = new Set<Listener>()

  async connect(): Promise<void> {}

  async query(text: string, values?: readonly unknown[]): Promise<QueryResult> {
    const verb = text.trimStart().slice(0, 8).toLowerCase()
    if (verb.startsWith('begin')) {
      this.#release = await hold()
      return run(text)
    }
    if (this.#release === undefined) {
      const release = await hold()
      try {
        return await run(text, values)
      } finally {
        release()
      }
    }
    try {
      return await run(text, values)
    } finally {
      if (verb.startsWith('commit') || verb.startsWith('rollback')) this.#leave()
    }
  }

  on(event: string, listener: Listener): this {
    if (event === 'notification') {
      this.#listeners.add(listener)
      listeners.add(listener)
    }
    return this
  }

  /** The server hears of a lost connection this way. The database is in the same page, so it never is. */
  once(): this {
    return this
  }

  release(): void {
    for (const listener of this.#listeners) listeners.delete(listener)
    this.#listeners.clear()
    // A client that comes back inside a transaction must not hold the others.
    if (this.#release !== undefined) void run('rollback').finally(() => this.#leave())
  }

  async end(): Promise<void> {
    this.release()
  }

  #leave(): void {
    const release = this.#release
    this.#release = undefined
    release?.()
  }
}

export { PoolClient as Client }

/** The pool: clients share the session, so it opens and closes nothing. */
export class Pool {
  async connect(): Promise<PoolClient> {
    return new PoolClient()
  }

  query(text: string, values?: readonly unknown[]): Promise<QueryResult> {
    return new PoolClient().query(text, values)
  }

  on(): this {
    return this
  }

  async end(): Promise<void> {}
}

export function escapeIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`
}
