// A draft that somebody fills in (RT-3, RT-5, I11, I15, I16): what goes out,
// what waits, and what the page says about it.

import { beforeEach, expect, test, vi } from 'vitest'
import { openLocal } from '../../../app/local.js'
import { type InstanceView, type Operation, RequestRefused } from '../../../client/client.js'
import {
  DraftSession,
  HANDLERS,
  PAUSE_MS,
  sessionOf,
  troubleOf,
  unfinishedProblems,
} from './session.js'

const definition = {
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [],
      fields: [
        { key: 'title', control: 'text', required: true },
        { key: 'total', control: 'money' },
        { key: 'sign', control: 'signature' },
      ],
      rules: [{ when: { '>': [{ var: 'total' }, 10] }, effect: 'require', targets: ['title'] }],
    },
  ],
}

let turn = 0
async function made(answer: (operation: Operation) => 'sent' | 'offline' | RequestRefused) {
  const sent: Operation[] = []
  const store = await openLocal({ storage: new Map(), secrets: new Map() })
  const state = { answer }
  const flush = async (): Promise<boolean> => {
    const result = await store.flush(async (entry) => {
      const operation = entry as unknown as Operation
      const said = state.answer(operation)
      if (said instanceof RequestRefused) {
        HANDLERS.refused(entry, said)
        return 'refused'
      }
      if (said === 'sent') sent.push(operation)
      return said
    })
    if (!result.stopped && result.sent > 0) HANDLERS.flushed()
    return !result.stopped
  }
  turn += 1
  let id = 0
  const session = sessionOf({
    instanceId: `draft-${turn}`,
    slug: 'purchase',
    stepKey: 'request',
    definition,
    actor: 'user:sam',
    outlet: { store, flush },
    now: () => 1000,
    ids: () => {
      id += 1
      return `op-${turn}-${id}`
    },
  })
  return { session, sent, store, state, flush }
}

beforeEach(() => {
  vi.useRealTimers()
})

test('the first change makes the draft, with a word about each field that a rule reads', async () => {
  const { session, sent } = await made(() => 'sent')
  session.set('title', 'Radar')
  await session.settle()
  session.set('title', 'Radar unit')
  session.set('total', 12)
  await session.settle()
  expect(sent.map((operation) => [operation.type, operation.payload])).toEqual([
    [
      'instance.started@1',
      { flow: 'purchase', instanceId: session.instanceId, values: { total: null, title: 'Radar' } },
    ],
    [
      'draft.edited@1',
      { instanceId: session.instanceId, values: { title: 'Radar unit', total: 12 } },
    ],
  ])
  expect(session.snapshot().save).toEqual({ kind: 'saved', at: 1000 })
})

test('a change waits for a pause of the keys', async () => {
  vi.useFakeTimers()
  const { session } = await made(() => 'sent')
  session.set('title', 'R')
  expect(session.loose).toBe(true)
  await vi.advanceTimersByTimeAsync(PAUSE_MS - 1)
  expect(session.snapshot().save.kind).toBe('none')
  await vi.advanceTimersByTimeAsync(1)
  expect(session.snapshot().save.kind).not.toBe('none')
})

test('an answer that the person took back goes out as null', async () => {
  const { session, sent } = await made(() => 'sent')
  session.set('total', 5)
  await session.settle()
  session.set('total', undefined)
  await session.settle()
  expect(sent[1]?.payload).toMatchObject({ values: { total: null } })
})

test('RT-3 I16 without a connection the page says this device, and later that it is saved', async () => {
  const { session, sent, store, state, flush } = await made(() => 'offline')
  session.set('title', 'Radar')
  await session.settle()
  expect(session.snapshot().save).toEqual({ kind: 'device' })
  expect(await store.readDraft(session.instanceId)).toMatchObject({
    state: 'saved',
    values: { title: 'Radar' },
  })
  state.answer = () => 'sent'
  await flush()
  await vi.waitFor(() => expect(session.snapshot().save.kind).toBe('saved'))
  expect(sent).toHaveLength(1)
  expect((await store.readDraft(session.instanceId))?.state).toBe('synced')
})

test('a signature stays out of the draft and goes with the submit (FM-8)', async () => {
  const { session, sent, store } = await made(() => 'sent')
  const over = vi.fn()
  session.onSubmitted = over
  session.set('title', 'Radar')
  session.set('sign', { typed: 'Sam Okoro' })
  expect(await session.submit()).toBeUndefined()
  expect(JSON.stringify(sent[0])).not.toContain('Sam Okoro')
  expect(sent[1]).toMatchObject({
    type: 'instance.submitted@1',
    payload: { version: 0, values: { total: null, sign: { typed: 'Sam Okoro' } } },
  })
  expect(over).toHaveBeenCalledOnce()
  expect(await store.readDraft(session.instanceId)).toBeUndefined()
})

test('FM-4 a refused submit names the fields and keeps every answer', async () => {
  const { session } = await made((operation) =>
    operation.type === 'instance.submitted@1'
      ? new RequestRefused(409, 'step request: title is required', [
          { path: 'title', message: 'is required' },
        ])
      : 'sent'
  )
  session.set('total', 3)
  const problem = await session.submit()
  expect(problem).toMatchObject({ kind: 'conflict' })
  expect(session.snapshot().errors).toEqual({ title: 'This field is required.' })
  expect(session.snapshot().values.total).toBe(3)
  session.set('title', 'Radar')
  expect(session.snapshot().errors).toEqual({})
})

test('RT-5 a submit without a connection waits and goes out by itself', async () => {
  const { session, state, flush } = await made(() => 'offline')
  const over = vi.fn()
  session.onSubmitted = over
  session.set('title', 'Radar')
  expect(await session.submit()).toBe('queued')
  expect(session.snapshot().submitWaits).toBe(true)
  state.answer = () => 'sent'
  await flush()
  await vi.waitFor(() => expect(over).toHaveBeenCalledOnce())
})

const view = (values: Record<string, unknown>, version = 1): InstanceView =>
  ({ values, version, tracker: [] }) as unknown as InstanceView

test('I15 a page that opens again takes the answers of this device over those of the server', async () => {
  const { session, store } = await made(() => 'offline')
  await store.saveDraft(session.instanceId, { title: 'Newer' }, 'saved', 0)
  await session.resume(view({ title: 'Older', total: 4 }))
  expect(session.snapshot().values).toEqual({ title: 'Newer', total: 4 })
  expect(session.snapshot().save.kind).toBe('device')
})

test('a change of another tab is offered and never taken by itself', async () => {
  const { session } = await made(() => 'sent')
  await session.resume(view({ title: 'One' }))
  session.reconcile(view({ title: 'One' }))
  expect(session.snapshot().elsewhere).toBeUndefined()
  session.reconcile(view({ title: 'Two' }))
  expect(session.snapshot()).toMatchObject({
    elsewhere: { title: 'Two' },
    values: { title: 'One' },
  })
  session.takeElsewhere()
  expect(session.snapshot()).toMatchObject({ values: { title: 'Two' }, elsewhere: undefined })
})

test('one draft has one session until it is over', async () => {
  const { session } = await made(() => 'sent')
  expect(session).toBeInstanceOf(DraftSession)
  await session.forget()
  const again = sessionOf({
    instanceId: session.instanceId,
    slug: 'purchase',
    stepKey: 'request',
    definition,
    actor: 'user:sam',
    outlet: { store: undefined, flush: async () => true },
  })
  expect(again).not.toBe(session)
})

test('RT-3 I15 an answer that the server refused goes out again with the next one', async () => {
  const { session, sent, store, state } = await made(() => 'sent')
  session.set('title', 'Radar')
  await session.settle()
  state.answer = () => new RequestRefused(403, 'the change was refused', [])
  session.set('total', 40)
  await session.settle()
  expect(session.snapshot().save.kind).toBe('failed')
  expect(session.loose).toBe(true)
  state.answer = () => 'sent'
  session.set('title', 'Radar unit')
  await session.settle()
  expect(sent.at(-1)?.payload).toMatchObject({ values: { title: 'Radar unit', total: 40 } })
  expect(session.snapshot().save.kind).toBe('saved')
  expect((await store.readDraft(session.instanceId))?.state).toBe('synced')
})

test('RT-3 a draft whose start was refused is started again and not edited', async () => {
  const { session, sent, state } = await made(
    () => new RequestRefused(403, 'the start was refused', [])
  )
  session.set('title', 'Radar')
  await session.settle()
  state.answer = () => 'sent'
  session.set('total', 40)
  await session.settle()
  expect(sent.map((operation) => operation.type)).toEqual(['instance.started@1'])
  expect(sent[0]?.payload).toMatchObject({ values: { title: 'Radar', total: 40 } })
})

test('I15 a request does not go out without an answer that the server refused', async () => {
  const { session, sent, state } = await made(() => 'sent')
  session.set('title', 'Radar')
  await session.settle()
  state.answer = (operation) =>
    operation.type === 'draft.edited@1'
      ? new RequestRefused(409, 'the draft takes no change', [])
      : 'sent'
  session.set('title', 'Another one')
  expect(await session.submit()).toMatchObject({ message: 'The draft takes no change.' })
  expect(sent.map((operation) => operation.type)).toEqual(['instance.started@1'])
})

test('RT-3 I16 what a page left unsent goes out when the draft opens again', async () => {
  const { session, sent, store } = await made(() => 'sent')
  await store.saveDraft(session.instanceId, { title: 'Newer', total: 4 }, 'saved', 0)
  await session.resume(view({ title: 'Older', total: 4 }))
  await vi.waitFor(() => expect(session.snapshot().save.kind).toBe('saved'))
  expect(sent.map((operation) => [operation.type, operation.payload])).toEqual([
    ['draft.edited@1', { instanceId: session.instanceId, values: { title: 'Newer' } }],
  ])
})

test('RT-3 a draft that the server has already takes the answers of this device as a change', async () => {
  const { session, sent, store } = await made((operation) =>
    operation.type === 'instance.started@1'
      ? new RequestRefused(409, 'the instance already exists', [])
      : 'sent'
  )
  await store.saveDraft(session.instanceId, { title: 'Newer' }, 'saved', 0)
  await session.resume(undefined)
  await vi.waitFor(() => expect(session.snapshot().save.kind).toBe('saved'))
  expect(sent.map((operation) => operation.payload)).toEqual([
    { instanceId: session.instanceId, values: { title: 'Newer' } },
  ])
})

test('RT-5 a submit that waits still says so after the page opened again', async () => {
  const { session, store, state, flush } = await made(() => 'offline')
  await store.saveDraft(session.instanceId, { title: 'Radar' }, 'saved', 0)
  await store.enqueue({
    id: 'waits',
    type: 'instance.submitted@1',
    payload: { instanceId: session.instanceId, version: 0, values: {} },
  })
  await session.resume(view({ title: 'Radar' }))
  expect(session.snapshot().submitWaits).toBe(true)
  state.answer = () => 'sent'
  await flush()
  await vi.waitFor(() => expect(session.submitted).toBe(true))
})

test('FM-4 I15 a date or an amount that nobody can read stops the request at its field', async () => {
  const { session } = await made(() => 'sent')
  const fields = [
    { key: 'title', control: 'text' },
    { key: 'day', control: 'date' },
    { key: 'total', control: 'money' },
    { key: 'items', control: 'repeating' },
  ] as const
  session.set('total', 40)
  for (const key of ['day', 'total', 'items']) session.hold(key, 'unreadable')
  expect(unfinishedProblems(session.snapshot().unfinished, fields)).toEqual({
    day: 'This is not a date. Enter one such as 24 Dec 2026, or empty the field.',
    total: 'This is not a number. Enter one such as 1250.50, or empty the field.',
    items: 'A number in these rows cannot be read. Enter it again.',
  })
  // Somebody corrects it, or takes it away.
  for (const key of ['day', 'total', 'items']) session.hold(key, undefined)
  expect(unfinishedProblems(session.snapshot().unfinished, fields)).toEqual({})
})

test('FM-1 FM-4 a file that is on its way or did not arrive stands beside its field', async () => {
  const { session } = await made(() => 'sent')
  const [title, scan] = [
    { key: 'title', control: 'text' },
    { key: 'scan', control: 'file' },
  ] as const
  session.hold('scan', 'sending')
  expect(unfinishedProblems(session.snapshot().unfinished, [title, scan])).toEqual({
    scan: 'Wait until the file is uploaded.',
  })
  session.hold('scan', 'failed')
  session.markAll(unfinishedProblems(session.snapshot().unfinished, [scan]))
  expect(session.snapshot().errors).toEqual({
    scan: 'This file was not uploaded. Try again or remove it.',
  })
  // A field that a rule took away holds nobody back.
  expect(unfinishedProblems(session.snapshot().unfinished, [title])).toEqual({})
  session.hold('scan', undefined)
  expect(session.snapshot()).toMatchObject({ unfinished: {}, errors: {} })
})

test('A4 RT-5 a submit that waited and is refused says that the request did not go out', async () => {
  const { session, state, flush } = await made(() => 'offline')
  session.set('total', 3)
  expect(await session.submit()).toBe('queued')
  state.answer = (operation) =>
    operation.type === 'instance.submitted@1'
      ? new RequestRefused(409, 'step request: title is required', [
          { path: 'title', message: 'is required' },
        ])
      : 'sent'
  await flush()
  await vi.waitFor(() => expect(session.snapshot().submitWaits).toBe(false))
  expect(session.snapshot().errors).toEqual({ title: 'This field is required.' })
  expect(troubleOf(session.snapshot())).toMatchObject({
    title: 'This request was not submitted',
    again: false,
  })
  expect(session.snapshot().save.kind, 'the answers did go out').not.toBe('failed')
  // The next try starts clean.
  state.answer = () => 'sent'
  session.set('title', 'Radar')
  expect(await session.submit()).toBeUndefined()
  expect(troubleOf(session.snapshot())).toBeUndefined()
})

test('A4 answers that are not saved say so with the reason and a way to try again', async () => {
  const { session } = await made(() => new RequestRefused(403, 'the start was refused', []))
  expect(troubleOf(session.snapshot())).toBeUndefined()
  session.set('title', 'Radar')
  await session.settle()
  expect(troubleOf(session.snapshot())).toEqual({
    title: 'Your last answers are not saved',
    text: 'The start was refused. They stay on this page until they are saved.',
    again: true,
  })
})
