import { expect, test } from 'vitest'
import {
  type BoardInstance,
  type BoardRow,
  boardRow,
  countRows,
  flowBoard,
  isAssigned,
  matchesFilter,
  matchesFilters,
  matchesText,
  median,
  openWork,
  pageRows,
  passesOf,
  readableInstances,
  readCursor,
  submissionNumber,
} from '../engine/board.js'
import type { FlowDefinition } from '../engine/definition.js'
import type { Event } from '../engine/operation.js'

// Issue #292, VT-7, VT-4, I8: the board shows where every submission stands.
// The rows and the numbers cover only what the reader may open.

const HOUR = 3_600_000
const NOW = 100 * 24 * HOUR
const FLOW = 'overload'

const definition: FlowDefinition = {
  schemaVersion: 2,
  steps: [
    { key: 'request', targets: [{ starter: 'starter' }] },
    { key: 'advisor', targets: [{ user: 'okafor' }] },
    { key: 'chair', targets: [{ group: 'chairs' }] },
    { key: 'registrar', targets: [{ team: 'registrars' }], deadlineMinutes: 120 },
  ],
}

let seq = 0
const event = (id: string, type: string, at: number, payload: object = {}): Event => {
  seq += 1
  return { seq, operationId: `op-${seq}`, type, at, payload: { instanceId: id, ...payload } }
}

const instance = (id: string, over: Partial<BoardInstance> = {}): BoardInstance => ({
  instanceId: id,
  flow: FLOW,
  definitionVersion: 'hash-1',
  connectorCalls: [],
  starter: 'sam',
  submitted: true,
  currentStep: 'advisor',
  assignees: [{ step: 'advisor', target: { user: 'okafor' }, members: ['okafor'] }],
  ...over,
})

const row = (id: string, over: Partial<BoardRow> = {}): BoardRow => ({
  id,
  number: submissionNumber(id),
  flow: FLOW,
  definitionVersion: 'hash-1',
  starter: 'sam',
  state: 'waiting',
  currentStep: 'advisor',
  stepIndex: 2,
  stepCount: 4,
  steps: [],
  assignees: [],
  unroutable: false,
  overdue: false,
  revisions: 0,
  ...over,
})

test('#292 I8 a reader gets the submissions they started, act on, or hold instance.read for', () => {
  const all = [
    instance('one'),
    instance('two', { starter: 'ada', assignees: [] }),
    instance('three', { flow: 'other', starter: 'ada', assignees: [] }),
  ]
  const ids = (actor: string, grants: Parameters<typeof readableInstances>[2]['grants'] = []) =>
    readableInstances(actor, all, { grants }).map((entry) => entry.instanceId)
  expect(ids('sam')).toEqual(['one'])
  expect(ids('okafor')).toEqual(['one'])
  expect(ids('mallory')).toEqual([])
  const read = { principal: 'priya', resource: `flow:${FLOW}`, scopes: ['instance.read'] }
  expect(ids('priya', [read])).toEqual(['one', 'two'])
  // Reading the flow or acting on a step by scope alone reads no submission.
  expect(ids('lin', [{ ...read, principal: 'lin', scopes: ['flow.read', 'flow.build'] }])).toEqual(
    []
  )
})

test('#292 VT-4 a draft exists for its starter alone, whatever the scopes', () => {
  const draft = instance('draft', { submitted: false, currentStep: 'request' })
  const grants = [{ principal: 'lin', resource: '*', scopes: ['instance.read', 'org.grants'] }]
  expect(readableInstances('lin', [draft], { grants })).toEqual([])
  expect(readableInstances('okafor', [draft], { grants: [] })).toEqual([])
  expect(readableInstances('sam', [draft], { grants: [] })).toEqual([draft])
})

test('#292 AS-4 a team target authorizes its members of now', () => {
  const held = instance('one', {
    currentStep: 'registrar',
    assignees: [{ step: 'registrar', target: { team: 'registrars' }, members: ['ana'] }],
  })
  const resolve = () => ['lee']
  expect(readableInstances('lee', [held], { grants: [], resolve })).toEqual([held])
  expect(readableInstances('ana', [held], { grants: [], resolve })).toEqual([])
})

test('#292 VT-7 a row says the step, who can act, since when and the due time', () => {
  const log = [
    event('one', 'instance.started@1', 0, { currentStep: 'request' }),
    event('one', 'instance.submitted@1', HOUR, { step: 'request', currentStep: 'advisor' }),
    event('one', 'step.claimed@1', 2 * HOUR, { step: 'advisor', holder: 'okafor' }),
    event('one', 'step.completed@1', 5 * HOUR, {
      step: 'advisor',
      currentStep: 'registrar',
      skipped: [{ step: 'chair', condition: true }],
    }),
  ]
  const waiting = instance('one', {
    currentStep: 'registrar',
    submittedAt: HOUR,
    revisions: { advisor: 2 },
    assignees: [
      { step: 'advisor', target: { user: 'okafor' }, members: ['okafor'] },
      { step: 'registrar', target: { team: 'registrars' }, members: ['ana', 'lee'] },
    ],
  })
  const read = (now: number) => boardRow(waiting, { definition, log, now })
  expect(read(6 * HOUR)).toEqual({
    id: 'one',
    number: 'ONE',
    flow: FLOW,
    definitionVersion: 'hash-1',
    starter: 'sam',
    state: 'waiting',
    currentStep: 'registrar',
    stepIndex: 3,
    stepCount: 3,
    steps: [
      { key: 'request', state: 'completed' },
      { key: 'advisor', state: 'completed' },
      { key: 'chair', state: 'skipped' },
      { key: 'registrar', state: 'unopened' },
    ],
    assignees: ['ana', 'lee'],
    unroutable: false,
    submittedAt: HOUR,
    stepSince: 5 * HOUR,
    dueAt: 7 * HOUR,
    overdue: false,
    revisions: 1,
  })
  expect(read(8 * HOUR).overdue).toBe(true)
})

test('#292 VT-7 a finished or closed submission waits on nobody and is never overdue', () => {
  const log = [
    event('one', 'instance.started@1', 0, { currentStep: 'request' }),
    event('one', 'instance.submitted@1', HOUR, { step: 'request', currentStep: 'registrar' }),
    event('one', 'instance.withdrawn@1', 9 * HOUR, { step: 'registrar' }),
  ]
  const closed = instance('one', {
    currentStep: undefined,
    withdrawal: 'withdrawn',
    previousStep: 'registrar',
    endedAt: 9 * HOUR,
    assignees: [{ step: 'registrar', target: { team: 'registrars' }, members: ['ana'] }],
  })
  const read = boardRow(closed, { definition, log, now: NOW })
  expect(read).toMatchObject({
    state: 'withdrawn',
    currentStep: 'registrar',
    assignees: [],
    overdue: false,
    doneAt: 9 * HOUR,
  })
  expect(read.dueAt).toBeUndefined()
  expect(read.stepSince).toBeUndefined()
})

test('#292 VT-7 the kinds overlap as the filters say, and a draft is in none by default', () => {
  const rows = [
    row('a'),
    row('b', { state: 'in-progress', holder: 'okafor', overdue: true }),
    row('c', { unroutable: true }),
    row('d', { state: 'done' }),
    row('e', { state: 'withdrawn' }),
    row('f', { state: 'draft' }),
  ]
  expect(countRows(rows)).toEqual({
    all: 5,
    waiting: 3,
    unclaimed: 2,
    overdue: 1,
    unroutable: 1,
    done: 1,
    rejected: 0,
    withdrawn: 1,
    cancelled: 0,
    draft: 1,
  })
  expect(rows.filter((entry) => matchesFilter(entry, 'draft')).map((entry) => entry.id)).toEqual([
    'f',
  ])
})

test('#292 VT-7 the search finds a starter, a printed number and an id', () => {
  const one = row('2c86eb3a-783a-4336-a176-c2addf756c67')
  expect(one.number).toBe('2C86EB')
  for (const text of ['ruiz', 'No. 2C86EB', '2c86', '', '2c86eb3a-783a']) {
    expect(matchesText(one, text, 'Ana Ruiz'), text).toBe(true)
  }
  expect(matchesText(one, 'lee', 'Ana Ruiz')).toBe(false)
  expect(matchesText(one, 'no.', 'Ana Ruiz')).toBe(false)
  expect(submissionNumber('instance-42')).toBe('0042')
})

test('#292 VT-7 pages follow one order, and a row that left between two reads hides none', () => {
  const rows = [
    row('new', { stepSince: 50 }),
    row('old', { stepSince: 10 }),
    row('done-late', { state: 'done', doneAt: 90 }),
    row('done-early', { state: 'done', doneAt: 20 }),
    row('mid', { stepSince: 30 }),
  ]
  const ids = (page: { readonly items: readonly BoardRow[] }) => page.items.map((entry) => entry.id)
  const first = pageRows(rows, { sort: 'age', limit: 2 })
  expect(ids(first)).toEqual(['old', 'mid'])
  const after = readCursor(JSON.parse(JSON.stringify(first.next)))
  expect(after).toBeDefined()
  if (after === undefined) return
  const moved = rows.filter((entry) => entry.id !== 'old')
  const second = pageRows(moved, { sort: 'age', limit: 9, after })
  expect(ids(second)).toEqual(['new', 'done-late', 'done-early'])
  expect(second.next).toBeUndefined()
  expect(readCursor(['x', 1, 'a'])).toBeUndefined()
})

test('#292 VT-7 a pass ends at a completion or a send back, and an undone one does not count', () => {
  const log = [
    event('one', 'instance.started@1', 0, { currentStep: 'request' }),
    event('one', 'instance.submitted@1', 10, { step: 'request', currentStep: 'advisor' }),
    event('one', 'step.completed@1', 30, { step: 'advisor', currentStep: 'registrar' }),
    event('one', 'step.sent-back@1', 70, { from: 'registrar', to: 'advisor' }),
    event('one', 'step.completed@1', 75, { step: 'advisor', currentStep: 'registrar' }),
  ]
  const undone = log[4]
  expect(passesOf(definition, log)).toEqual([
    { step: 'advisor', from: 10, to: 30 },
    { step: 'registrar', from: 30, to: 70 },
    { step: 'advisor', from: 70, to: 75 },
  ])
  const after = [...log, event('one', 'event.undone@1', 80, { eventId: undone?.seq })]
  expect(passesOf(definition, after)).toHaveLength(2)
})

test('#292 VT-4 the time a request form is back with its starter is not a pass', () => {
  const log = [
    event('one', 'instance.started@1', 0, { currentStep: 'request' }),
    event('one', 'instance.submitted@1', 10, { step: 'request', currentStep: 'advisor' }),
    event('one', 'step.sent-back@1', 20, { from: 'advisor', to: 'request' }),
    event('one', 'instance.submitted@1', 500, { step: 'request', currentStep: 'advisor' }),
  ]
  expect(passesOf(definition, log)).toEqual([{ step: 'advisor', from: 10, to: 20 }])
})

test('#292 VT-7 the board counts each step and names the one that holds the flow up', () => {
  const rows = [
    row('a', { stepSince: 40 }),
    row('b', { stepSince: 15 }),
    row('c', { currentStep: 'registrar', stepSince: 60, overdue: true }),
    row('d', { currentStep: 'archive', stepSince: 5 }),
    row('e', { state: 'done', submittedAt: NOW - 8 * HOUR, doneAt: NOW - 2 * HOUR }),
    row('f', { state: 'done', submittedAt: 0, doneAt: 10 * HOUR }),
    row('g', { state: 'withdrawn' }),
  ]
  const passes = [
    { step: 'advisor', from: 0, to: 100 },
    { step: 'advisor', from: 0, to: 300 },
    { step: 'registrar', from: 0, to: 50 },
  ]
  const board = flowBoard(definition, rows, passes, NOW)
  expect(board.steps.map((step) => [step.key, step.waiting, step.overdue])).toEqual([
    ['request', 0, 0],
    ['advisor', 2, 0],
    ['chair', 0, 0],
    ['registrar', 1, 1],
    ['archive', 1, 0],
  ])
  expect(board.steps[1]).toMatchObject({ index: 2, oldestSince: 15, medianMs: 200, passes: 2 })
  expect(board.steps[0]?.form).toBe(true)
  expect(board.steps[4]?.retired).toBe(true)
  expect(board.totals).toEqual({
    waiting: 4,
    overdue: 1,
    doneThisWeek: 1,
    done: 2,
    rejected: 0,
    medianMs: 8 * HOUR,
  })
  expect(board.bottleneck).toEqual({ step: 'registrar', reason: 'overdue' })
  const calm = rows.map((entry) => ({ ...entry, overdue: false }))
  expect(flowBoard(definition, calm, passes, NOW).bottleneck).toEqual({
    step: 'advisor',
    reason: 'slowest',
  })
  // One measured step is no comparison.
  expect(flowBoard(definition, calm, passes.slice(0, 2), NOW).bottleneck).toBeUndefined()
})

test('#292 the median is the middle value, or the mean of the two in the middle', () => {
  expect(median([])).toBeUndefined()
  expect(median([5])).toBe(5)
  expect(median([9, 1, 5])).toBe(5)
  expect(median([1, 2, 10, 4])).toBe(3)
})

test('#290 AS-2 AS-7 a person holds a task, may take one, or has yet to decide one', () => {
  const target = { team: 'managers' }
  const assignees = [{ step: 'review', target, members: ['user:gone'] }]
  const work = openWork(
    [{ holder: 'user:ana', assignees }, { assignees }, { assignees, pending: ['user:okafor'] }],
    () => ['user:ana', 'user:okafor']
  )
  expect(work.get('user:ana')).toEqual({ holding: 1, waiting: 1 })
  expect(work.get('user:okafor')).toEqual({ holding: 0, waiting: 2 })
  expect(work.has('user:gone'), 'a team answers with its members now (AS-4)').toBe(false)
})

test('VT-7 the list sorts by any column both ways, and an empty cell stays last', () => {
  const subjects: Record<string, string> = { a: 'plan 10', b: 'Plan 9', d: 'éclair' }
  const rows = ['a', 'b', 'c', 'd'].map((id) => row(id))
  const sort = (one: BoardRow) => subjects[one.id]
  const ids = (order?: 'asc' | 'desc') =>
    pageRows(rows, { sort, limit: 9, ...(order === undefined ? {} : { order }) }).items.map(
      ({ id }) => id
    )
  expect(ids()).toEqual(['d', 'b', 'a', 'c'])
  expect(ids('desc')).toEqual(['a', 'b', 'd', 'c'])
  // A page goes on where the one before it stopped, in either direction.
  const first = pageRows(rows, { sort, order: 'desc', limit: 2 })
  const after = readCursor(JSON.parse(JSON.stringify(first.next)))
  const second = pageRows(rows, { sort, order: 'desc', limit: 2, ...(after ? { after } : {}) })
  expect([...first.items, ...second.items].map(({ id }) => id)).toEqual(ids('desc'))
  const waits = [row('new', { stepSince: 9 }), row('old', { stepSince: 1 })]
  const age = (order: 'asc' | 'desc') =>
    pageRows(waits, { sort: 'age', order, limit: 9 }).items.map(({ id }) => id)
  expect([age('desc'), age('asc')]).toEqual([
    ['old', 'new'],
    ['new', 'old'],
  ])
})

test('VT-7 AS-2 any of several states, and the person that a step waits for', () => {
  const open = row('one', { assignees: ['ana', 'lee'] })
  const held = row('two', { assignees: ['ana', 'lee'], holder: 'lee', state: 'in-progress' })
  const done = row('three', { state: 'done' })
  const kept = (...states: Parameters<typeof matchesFilters>[1] & object) =>
    [open, held, done].filter((one) => matchesFilters(one, states)).map(({ id }) => id)
  expect(kept('done', 'unclaimed')).toEqual(['one', 'three'])
  expect(kept()).toEqual(['one', 'two', 'three'])
  const waitsFor = (person?: string) =>
    [open, held, done].filter((one) => isAssigned(one, person)).map(({ id }) => id)
  expect([waitsFor('ana'), waitsFor('lee'), waitsFor()]).toEqual([['one'], ['one', 'two'], ['one']])
})
