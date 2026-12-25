// FM-1, FM-3, FM-4, FM-8, D5, I2, I4, I8, DX-1, ADR 0031: the files of the
// requests, over HTTP. Whoever may change a file field may upload to it, and
// whoever reads the field reads the file: both answers come from the engine's
// read of the instance. The log holds what a file is, and `FileStore` holds its
// bytes.

import { createHash, randomUUID } from 'node:crypto'
import type { Context, Hono } from 'hono'
import type { Pool, PoolClient } from 'pg'
import { agentRefusal } from '../engine/agents.js'
import { fieldsOf } from '../engine/definition.js'
import { type FileValue, fileKeys, type StoredFile, shownFiles } from '../engine/files.js'
import { publishedByHash } from '../engine/flow.js'
import { instanceOf, type ProjectedInstance, readInstance } from '../engine/instances.js'
import { withStanding } from '../engine/standing.js'
import { requestEditable } from '../engine/submission.js'
import { isClearedSeedRecord, type Principal, readDisplayNames, readLog } from './db.js'
import type { Door } from './door.js'
import { cleanName, disposition, FILE_KINDS, mayShowInline, typeOfFile } from './filetypes.js'
import { grantsFor } from './intents.js'
import { readerOf } from './reader.js'
import { readRequests } from './requests.js'
import { rightsNow } from './standing.js'

/** Where the bytes of the files are. Another store, such as one that speaks S3, is these three calls. */
export type FileStore = {
  readonly put: (client: PoolClient, id: string, bytes: Uint8Array) => Promise<void>
  readonly get: (id: string) => Promise<Uint8Array | undefined>
  readonly remove: (client: PoolClient, ids: readonly string[]) => Promise<void>
}

/** The bytes in PostgreSQL, one row for each file, so one backup of the database holds everything. */
export function postgresFiles(pool: Pool): FileStore {
  return {
    put: async (client, id, bytes) => {
      await client.query('insert into file_contents (id, bytes) values ($1, $2)', [
        id,
        Buffer.from(bytes),
      ])
    },
    get: async (id) => {
      const found = await pool.query<{ bytes: Uint8Array }>(
        'select bytes from file_contents where id = $1',
        [id]
      )
      return found.rows[0]?.bytes
    },
    remove: async (client, ids) => {
      await client.query('delete from file_contents where id = any($1::text[])', [ids])
    },
  }
}

/** The most files that one request may have uploaded and not yet thrown away. */
const MAX_FILES = 200

/** The time that the limit of one person counts over. */
const QUOTA_MS = 24 * 3_600_000

/** How long a file waits for a draft or a step that holds it. */
export const UNHELD_MS = 24 * 3_600_000

/** The types that the interface may offer to choose. */
export const FILE_TYPES: readonly string[] = FILE_KINDS.map(({ type }) => type)
export const FILE_EXTENSIONS: readonly string[] = FILE_KINDS.flatMap(({ extensions }) => extensions)

/** The largest file that this installation takes. */
export function maxFileBytes(config: Door['config']): number {
  return Math.floor(config.files.maxMegabytes * 1024 * 1024)
}

type Read = {
  readonly instance: ProjectedInstance
  /** The fields that the reader may change now (FM-3). */
  readonly editable: readonly string[]
  readonly step: (field: string) => { readonly key: string; readonly label?: string } | undefined
  readonly isFile: (field: string) => boolean
  /** The files of the fields that the reader sees, over all the steps of the request (FM-3, I8). */
  readonly files: ReadonlyMap<string, FileValue>
}

export function mountFiles(
  app: Hono,
  door: Door,
  store: FileStore = postgresFiles(door.pool)
): void {
  const { pool, config } = door

  /** The request as one person reads it, or the answer to somebody who may not. */
  const read = async (c: Context, principal: Principal): Promise<Read | Response> => {
    const id = c.req.param('instanceId') ?? ''
    const missing = () => c.json({ error: 'the log holds no such instance' }, 404)
    if (await isClearedSeedRecord(pool, 'instance', id)) return missing()
    const log = await readLog(pool)
    const instance = instanceOf(log, id)
    const published =
      instance === undefined ? undefined : publishedByHash(log, instance.definitionVersion)
    if (instance === undefined || published === undefined) return missing()
    const { definition } = published
    const keys = fileKeys(definition)
    const step: Read['step'] = (field) => {
      const found = definition.steps
        .flatMap((each) => fieldsOf(each).map((entry) => ({ step: each.key, ...entry })))
        .find((entry) => entry.key === field)
      if (found === undefined) return undefined
      return { key: found.step, ...(found.label === undefined ? {} : { label: found.label }) }
    }
    const shared = { instance, step, isFile: (field: string) => keys.has(field) }
    // A draft is its starter's alone, and its rules may still wait for an answer.
    const [request] = definition.steps
    if (instance.submitted === false && instance.starter === principal.id && request) {
      return {
        ...shared,
        editable: instance.currentStep === undefined ? [] : requestEditable(request),
        files: shownFiles(definition, instance.values ?? {}),
      }
    }
    const reader = readerOf(principal, log, await rightsNow(pool, log, Date.now(), principal.id))
    const view = readInstance(
      principal.id,
      withStanding(instance, instance.flow, definition, reader.standing),
      { flow: instance.flow, definition, log, grants: grantsFor(log, principal) },
      await door.resolver(log, definition, instance)
    )
    if (view === undefined) {
      return c.json({ error: 'the principal may not read the instance' }, 403)
    }
    // The open form may show a field that the steps before it did not.
    const shown = {
      ...(await readRequests(pool)).valuesFor(reader, id),
      ...view.values,
    }
    return {
      ...shared,
      editable: view.withdrawal === undefined ? view.editable : [],
      files: shownFiles(definition, shown),
    }
  }

  app.post('/api/v1/instances/:instanceId/files/:field', async (c) => {
    const entered = await door.enter(c, 'change')
    if ('refusal' in entered) return entered.refusal
    const { principal } = entered.caller
    const found = await read(c, principal)
    if (found instanceof Response) return found
    const { instance } = found
    const field = c.req.param('field')
    // An agent fills in a draft. The files of a later step belong to its decision (AG-3).
    if (principal.agent !== undefined && instance.submitted !== false) {
      const { status, ...refusal } = agentRefusal(
        principal.agent,
        'a person has to upload to this step; an agent uploads to a draft'
      )
      return c.json(refusal, status)
    }
    if (instance.currentStep === undefined || instance.withdrawal !== undefined) {
      return c.json({ error: 'the request is closed and takes no file' }, 409)
    }
    // The engine says who may change a field now: the starter of a draft, or the
    // person who has the open step (FM-3, FM-7).
    if (!found.isFile(field) || !found.editable.includes(field)) {
      return c.json({ error: `you may not change a file field ${field} on this step (FM-3)` }, 403)
    }
    const name = cleanName(c.req.query('name') ?? '')
    if (name === '') return c.json({ error: 'name is the name of the file' }, 400)
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    const max = maxFileBytes(config)
    if (bytes.length > max) {
      return c.json({ error: `a file has at most ${config.files.maxMegabytes} MB` }, 413)
    }
    const kind = typeOfFile(name, bytes)
    if ('refusal' in kind) return c.json({ error: kind.refusal }, 415)
    const file: StoredFile = {
      id: randomUUID(),
      name,
      size: bytes.length,
      type: kind.type,
      sha256: sha256(bytes),
      instanceId: instance.instanceId,
      field,
    }
    const now = Date.now()
    const kept = await transaction(pool, async (client) => {
      // One upload of a person counts after the other, or many at once pass each limit.
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `coforms.files ${principal.id}`,
      ])
      const count = await client.query<{ files: number; bytes: string }>(
        `select (select count(*)::int from files f join file_contents using (id)
                 where f.instance_id = $1) as files,
                (select coalesce(sum(size), 0) from files
                 where uploaded_by = $2 and uploaded_at > $3) as bytes`,
        [instance.instanceId, principal.id, now - QUOTA_MS]
      )
      const [held] = count.rows
      if ((held?.files ?? 0) >= MAX_FILES) return 'files'
      if (Number(held?.bytes ?? 0) + bytes.length > config.files.dailyMegabytes * 1024 * 1024) {
        return 'bytes'
      }
      await insertFile(client, file, principal.id, now)
      await store.put(client, file.id, bytes)
      return 'kept'
    })
    if (kept === 'files') {
      return c.json({ error: `a request holds at most ${MAX_FILES} files` }, 409)
    }
    if (kept === 'bytes') {
      const most = config.files.dailyMegabytes
      const error = `one person uploads at most ${most} MB in a day; try again tomorrow`
      return c.json({ error, code: 'upload-limit' }, 429)
    }
    return c.json(fileValueOf(file), 201)
  })

  app.get('/api/v1/instances/:instanceId/files', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    const found = await read(c, entered.caller.principal)
    if (found instanceof Response) return found
    const files = [...found.files]
    const rows = await pool.query<{
      id: string
      uploaded_by: string | null
      uploaded_at: string
      held: boolean
    }>(
      `select f.id, f.uploaded_by, f.uploaded_at, c.id is not null as held
       from files f left join file_contents c on c.id = f.id where f.id = any($1::text[])`,
      [files.map(([, file]) => file.id)]
    )
    const known = new Map(rows.rows.map((row) => [row.id, row]))
    const names = await readDisplayNames(pool, [
      ...new Set(rows.rows.flatMap((row) => row.uploaded_by ?? [])),
    ])
    return c.json({
      items: files.map(([field, file]) => {
        const row = known.get(file.id)
        const step = found.step(field)
        const by = row?.uploaded_by ?? undefined
        return {
          field,
          ...(step?.label === undefined ? {} : { label: step.label }),
          step: step?.key ?? '',
          file,
          content: row?.held === true ? 'available' : 'removed',
          ...(row === undefined ? {} : { uploadedAt: Number(row.uploaded_at) }),
          ...(by === undefined ? {} : { uploadedBy: { id: by, displayName: names.get(by) ?? by } }),
        }
      }),
    })
  })

  app.get('/api/v1/instances/:instanceId/files/:field', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    const found = await read(c, entered.caller.principal)
    if (found instanceof Response) return found
    // A field that the reader may not see answers like one that holds no file (I8).
    const file = found.files.get(c.req.param('field'))
    if (file === undefined) return c.json({ error: 'the field shows you no file' }, 404)
    const bytes = await store.get(file.id)
    if (bytes === undefined) {
      return c.json({ error: 'the content of the file was removed', code: 'file-removed' }, 410)
    }
    // The log and the signatures name the digest, so nobody opens another content as this file.
    if (sha256(bytes) !== file.sha256) {
      console.error(`the content of the file ${file.id} is not what the log says`)
      return c.json({ error: 'the content of the file is damaged', code: 'file-damaged' }, 500)
    }
    const inline = c.req.query('inline') === 'true' && mayShowInline(file.type)
    return c.body(new Uint8Array(bytes), 200, {
      'content-type': file.type,
      'content-length': String(bytes.length),
      'content-disposition': disposition(inline ? 'inline' : 'attachment', file.name),
      'content-security-policy': contentPolicy(file.type),
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'private, no-store',
    })
  })
}

/**
 * What the browser may do with a content. Nobody checked what a person sent,
 * so it runs nothing and loads nothing. The `sandbox` gives it an origin of its
 * own as well; a PDF goes without, because browsers then refuse to show one.
 */
function contentPolicy(type: string): string {
  const closed =
    "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
  if (type !== 'application/pdf') return `${closed}; sandbox`
  return "script-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** The value of the field, without what only the store needs. */
function fileValueOf({ id, name, size, type, sha256 }: FileValue): FileValue {
  return { id, name, size, type, sha256 }
}

/** Record what one file is. `importFiles` and the demo write the same row. */
export async function insertFile(
  client: Pick<PoolClient, 'query'>,
  file: StoredFile,
  by: string | undefined,
  at: number
): Promise<void> {
  await client.query(
    `insert into files (id, instance_id, field, name, type, size, sha256, uploaded_by, uploaded_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      file.id,
      file.instanceId,
      file.field,
      file.name,
      file.type,
      file.size,
      file.sha256,
      by ?? null,
      at,
    ]
  )
}

/** The files that were uploaded for one request and still have a content, by id. */
export async function readStoredFiles(
  pool: Pool,
  instanceId: string | undefined
): Promise<ReadonlyMap<string, StoredFile>> {
  if (instanceId === undefined) return new Map()
  const found = await pool.query<{
    id: string
    field: string
    name: string
    type: string
    size: string
    sha256: string
  }>(
    `select f.id, f.field, f.name, f.type, f.size, f.sha256
     from files f join file_contents using (id) where f.instance_id = $1`,
    [instanceId]
  )
  return new Map(found.rows.map((row) => [row.id, { ...row, size: Number(row.size), instanceId }]))
}

/**
 * Throw away the files that nobody sent (ADR 0031): uploaded more than a day
 * ago, not in the answers that the request holds now, and never part of a
 * submit or of a completion. A file that somebody decided on stays, also when a
 * later one took its place, because the log and the signatures name it.
 */
export async function sweepFiles(pool: Pool, now: number): Promise<number> {
  return transaction(pool, async (client) => {
    const gone = await client.query<{ id: string }>(
      `delete from files f
       where f.uploaded_at < $1
         and not exists (
           select 1 from instances i, jsonb_each(i.values) v
           where i.id = f.instance_id and jsonb_typeof(v.value) = 'object'
             and v.value->>'id' = f.id)
         and not exists (
           select 1 from events e, jsonb_each(case jsonb_typeof(e.payload->'values')
             when 'object' then e.payload->'values' else '{}'::jsonb end) v
           where e.payload->>'instanceId' = f.instance_id
             and e.type in ('instance.submitted@1', 'step.completed@1')
             and jsonb_typeof(v.value) = 'object' and v.value->>'id' = f.id)
       returning f.id`,
      [now - UNHELD_MS]
    )
    const ids = gone.rows.map(({ id }) => id)
    if (ids.length > 0) await postgresFiles(pool).remove(client, ids)
    return ids.length
  })
}

async function transaction<T>(pool: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    const result = await run(client)
    await client.query('commit')
    return result
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}
