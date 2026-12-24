import type { Pool } from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type FlowDefinition, parse } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { contentHash } from '../engine/instance.js'
import {
  appendOperation,
  createDatabaseIfMissing,
  createPool,
  draftSavedBy,
  exportStore,
  readFlowProjection,
  readHead,
  readLog,
  rebuild,
  runMigrations,
  StaleBasis,
  saveDraft,
  savedCopy,
  settleDraft,
  settleDrafts,
} from '../server/db.js'
import { createHub, followLog } from '../server/realtime.js'
import { databaseUrlForRun, queryDatabase, testDatabaseUrl } from './config.js'

// DF-3, S03, I4, I14, I15, ADR 0022: a save of the builder is durable and
// everybody reads it at once, and the log gets the saves of one person as one
// attributed change. The suite needs PostgreSQL only.

const url = databaseUrlForRun(testDatabaseUrl(), 'draft_saves')
let pool: Pool
let count = 0

const drop = (): void => {
  const name = new URL(url).pathname.slice(1)
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
}
const labelled = (label: string): FlowDefinition =>
  parse(
    JSON.stringify({
      schemaVersion: 2,
      steps: [
        {
          key: 'request',
          targets: [{ starter: 'starter' }],
          fields: [{ key: 'summary', control: 'text', label }],
        },
      ],
    })
  )
const deps = (at: number) => ({ clock: () => at, ids: () => `op-${++count}` })

/** Save one definition as the builder does, based on the draft that is there. */
async function save(slug: string, label: string, actor: string, at: number): Promise<void> {
  const seq = await readHead(pool)
  const flow = (await readFlowProjection(pool, slug))?.flow ?? createFlow(slug)
  const { operation } = push(flow, labelled(label), deps(at), actor)
  const draftHash = contentHash(flow.draft as FlowDefinition)
  await saveDraft(pool, operation, { slug, seq, draftHash })
}
const created = async (slug: string): Promise<void> => {
  await appendOperation(
    pool,
    push(createFlow(slug), labelled('First'), deps(1), 'user:ana').operation
  )
}
const changesOf = async (slug: string) =>
  (await readLog(pool))
    .filter((event) => (event.payload.flow ?? event.payload.slug) === slug)
    .map((event) => [event.type.split('@')[0], event.actor, event.at])
const draftOf = async (slug: string) => (await readFlowProjection(pool, slug))?.flow.draft

beforeAll(async () => {
  drop()
  await createDatabaseIfMissing(url)
  pool = createPool(url)
  await runMigrations(pool)
})
afterAll(async () => {
  await pool?.end()
  drop()
})

test('DF-3 I4 I14 an hour of typing is one change on the log, and the draft is always the last save', async () => {
  await created('typing')
  for (let at = 10; at < 60; at += 1) await save('typing', `Label ${at}`, 'user:ana', at)
  expect(await changesOf('typing')).toEqual([['config.definition.changed', 'user:ana', 1]])
  expect(await draftOf('typing')).toEqual(labelled('Label 59'))
  expect(await draftSavedBy(pool, 'typing')).toBe('user:ana')

  // The author still types, then pauses.
  expect(await settleDrafts(pool, 58)).toBe(0)
  expect(await settleDrafts(pool, 59)).toBe(1)
  expect(await settleDrafts(pool, 59)).toBe(0)
  expect(await changesOf('typing')).toEqual([
    ['config.definition.changed', 'user:ana', 1],
    ['config.definition.changed', 'user:ana', 59],
  ])
  expect(await draftSavedBy(pool, 'typing')).toBeUndefined()
  const kept = await pool.query('select 1 from flow_saves where slug = $1', ['typing'])
  expect(kept.rows).toHaveLength(20)
})

test('S03 I14 another person, a dry run and a publication put what waits on the log first', async () => {
  await created('shared')
  await save('shared', 'By Ana', 'user:ana', 10)
  await save('shared', 'By Ben', 'user:ben', 11)
  expect(await changesOf('shared')).toEqual([
    ['config.definition.changed', 'user:ana', 1],
    ['config.definition.changed', 'user:ana', 10],
  ])
  await settleDraft(pool, 'shared')
  await save('shared', 'By Ana again', 'user:ana', 12)
  const stored = await readFlowProjection(pool, 'shared')
  if (stored === undefined) throw new Error('the flow is gone')
  await appendOperation(pool, publish(stored.flow, deps(13), 'user:cleo').operation)
  expect((await changesOf('shared')).slice(2)).toEqual([
    ['config.definition.changed', 'user:ben', 11],
    ['config.definition.changed', 'user:ana', 12],
    ['config.definition.published', 'user:cleo', 13],
  ])
})

test('S03 I5 a write decided on an older draft lands nowhere, and the older draft is the base of a merge', async () => {
  await created('race')
  const seq = await readHead(pool)
  const old = await readFlowProjection(pool, 'race')
  await save('race', 'First save', 'user:ana', 10)
  await save('race', 'Second save', 'user:ana', 11)
  const draftHash = contentHash(old?.flow.draft as FlowDefinition)
  const late = push(old?.flow ?? createFlow('race'), labelled('Late'), deps(12), 'user:ben')
  await expect(
    saveDraft(pool, late.operation, { slug: 'race', seq, draftHash })
  ).rejects.toBeInstanceOf(StaleBasis)
  await expect(
    appendOperation(pool, late.operation, { flow: { slug: 'race', seq, draftHash } })
  ).rejects.toBeInstanceOf(StaleBasis)
  expect(await draftOf('race')).toEqual(labelled('Second save'))
  // Ben read the first save, which the log never got.
  const first = labelled('First save')
  expect(await savedCopy(pool, 'race', contentHash(first))).toEqual(first)
})

test('I4 I15 a rebuild keeps a save that waits, and a backup puts it on the log', async () => {
  await created('kept')
  await save('kept', 'Not on the log', 'user:ana', 10)
  await rebuild(pool)
  expect(await draftOf('kept')).toEqual(labelled('Not on the log'))
  const backup = await exportStore(pool, 'test', 20)
  expect(backup.events.at(-1)).toMatchObject({ actor: 'user:ana', at: 10 })
  await rebuild(pool)
  expect(await draftOf('kept')).toEqual(labelled('Not on the log'))
})

test('RT-1 S03 a save reaches the others at once, before the log has it', async () => {
  await created('live')
  const hub = createHub()
  hub.configure({
    authenticate: async () => undefined,
    authorize: async () => 'ok',
    head: () => readHead(pool),
  })
  const heard: unknown[] = []
  const publishing = { ...hub, publish: (event: { payload: unknown }) => heard.push(event.payload) }
  const stop = await followLog(publishing as never, pool)
  const began = performance.now()
  await save('live', 'Now', 'user:ana', 10)
  while (heard.length === 0 && performance.now() - began < 3000)
    await new Promise((again) => setTimeout(again, 2))
  await stop()
  expect(heard).toEqual([{ flow: 'live' }])
  expect(performance.now() - began).toBeLessThan(500)
})
