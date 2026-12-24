import { expect, test } from 'vitest'
import { apply, emptyState } from '../engine/apply.js'
import type { Grant } from '../engine/authorize.js'
import { type JsonValue, parse, serialize } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { instanceOf, readInstance } from '../engine/instances.js'
import type { Event, Log, OperationDeps } from '../engine/operation.js'
import {
  canonicalText,
  checkSignature,
  readMark,
  type Signature,
  signMarks,
} from '../engine/signature.js'
import { resolveClientOperation } from '../server/intents.js'

// FM-8, FM-3, FM-4, I4, I6, I8, I9, A9, ADR 0020: a signature. The client
// sends a mark; the engine records who, when and what, and each read checks it
// again. Every action runs through the resolver of the release server.

const SLUG = 'purchase'
const SAM = 'user:sam'
const MARA = 'user:mara'
const INGRID = 'user:ingrid'
const JOAN = 'user:joan'
const DRAWN = { drawn: [[10, 100, 60, 40, 120, 150, 200, 80]] }

const FILE = {
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: [
        { key: 'item', control: 'text', label: 'Item' },
        { key: 'total', control: 'money', label: 'Total' },
        { key: 'salary_note', control: 'text', label: 'Private note' },
      ],
      editable: ['item', 'total', 'salary_note'],
    },
    {
      key: 'manager',
      targets: [{ user: MARA }],
      fields: [
        { key: 'item', control: 'text', label: 'Item' },
        { key: 'total', control: 'money', label: 'Total' },
      ],
      editable: ['total'],
      outcomes: ['approve', 'send_back'],
    },
    {
      key: 'director',
      targets: [{ user: INGRID }, { user: JOAN }],
      takeover: 'always',
      fields: [
        { key: 'item', control: 'text', label: 'Item' },
        { key: 'total', control: 'money', label: 'Total' },
        { key: 'salary_note', control: 'text', label: 'Private note' },
        { key: 'terms', control: 'static', label: 'Terms' },
        { key: 'reason', control: 'long-text', label: 'Reason' },
        {
          key: 'approval',
          control: 'signature',
          label: 'Approval',
          statement: 'I approve this purchase',
          required: true,
        },
      ],
      visible: ['item', 'total', 'salary_note', 'terms', 'reason', 'approval'],
      editable: ['reason', 'approval'],
      outcomes: ['approve', 'send_back'],
      rules: [
        {
          when: { '!=': [{ var: 'context.user' }, INGRID] },
          effect: 'hide',
          targets: ['salary_note'],
        },
      ],
    },
    { key: 'finance', targets: [{ user: MARA }], outcomes: ['file', 'send_back'] },
  ],
}

const grants: readonly Grant[] = [
  { principal: 'x', scopes: ['instance.start', 'instance.read'], resource: `flow:${SLUG}` },
  {
    principal: 'x',
    scopes: ['step.outcome:approve', 'step.outcome:send_back', 'step.outcome:file'],
    resource: `flow:${SLUG}`,
  },
]

type Answer = ReturnType<typeof resolveClientOperation>

/** One flow in memory: every call is one client intent of one person. */
function desk(file: unknown = FILE) {
  let count = 0
  const deps = (): OperationDeps => ({ clock: () => 1, ids: () => `op-${++count}` })
  const pushed = push(createFlow(SLUG), parse(JSON.stringify(file)), deps(), 'user:dana')
  const published = publish(pushed.flow, deps(), 'user:dana')
  let state = apply(published.operation, apply(pushed.operation, emptyState))
  let now = 1_000
  const post = (actor: string, type: string, payload: Record<string, unknown>): Answer => {
    now += 1_000
    const answer = resolveClientOperation(
      {
        log: state.log,
        principal: { id: actor, groups: [] },
        grants,
        resolver: () => (target) =>
          'user' in target ? [target.user] : 'starter' in target ? [SAM] : [],
        now: () => now,
      },
      // The client's clock is wrong on purpose, and it names somebody else.
      {
        id: `op-${++count}`,
        type,
        at: 5,
        actor: 'user:somebody',
        payload: { instanceId: 'i1', ...payload },
      }
    )
    if ('operation' in answer) state = apply(answer.operation, state)
    return answer
  }
  const instance = () => {
    const held = instanceOf(state.log, 'i1')
    if (held === undefined) throw new Error('no instance')
    return held
  }
  const version = () => instance().version ?? 0
  const must = (answer: Answer): void => {
    if (!('operation' in answer)) throw new Error(answer.error)
  }
  return {
    post,
    instance,
    log: () => state.log,
    now: () => now,
    start: (values: Record<string, JsonValue>) => {
      must(post(SAM, 'instance.started@1', { flow: SLUG, values }))
      must(post(SAM, 'instance.submitted@1', { version: 0, values: {} }))
    },
    claim: (actor: string) => must(post(actor, 'step.claimed@1', { expectedVersion: version() })),
    complete: (actor: string, outcome: string, values: Record<string, JsonValue> = {}) =>
      post(actor, 'step.completed@1', { version: version(), outcome, values }),
    back: (actor: string, to: string) =>
      must(post(actor, 'step.sent-back@1', { version: version(), to, comment: 'again' })),
    read: (actor: string, log: Log = state.log) => {
      const held = instanceOf(log, 'i1')
      if (held === undefined) throw new Error('no instance')
      const definition = parse(JSON.stringify(file))
      const view = readInstance(actor, held, { flow: SLUG, definition, log, grants })
      if (view === undefined) throw new Error('no view')
      return view
    },
  }
}

/** A request that waits for the director's signature. */
function waiting() {
  const at = desk()
  at.start({ item: 'Case', total: 6200, salary_note: 'over budget' })
  at.claim(MARA)
  at.complete(MARA, 'approve')
  at.claim(INGRID)
  return at
}

const errorsOf = (answer: Answer): unknown => ('error' in answer ? answer.errors : undefined)

test('FM-8 the engine records who signed, when, how, the meaning and the hash', () => {
  const at = waiting()
  const answer = at.complete(INGRID, 'approve', {
    reason: 'Within the plan',
    approval: { typed: '  Ingrid Soto ' },
  })
  if (!('operation' in answer)) throw new Error(answer.error)
  const { signatures, values } = answer.operation.payload as {
    signatures: Record<string, Signature>
    values: Record<string, JsonValue>
  }
  // The signature is no value, and the values are what the step captured.
  expect(values).toEqual({ reason: 'Within the plan' })
  expect(signatures.approval).toMatchObject({
    signer: INGRID,
    // The clock of the server, not the 5 that the client sent.
    at: at.now(),
    step: 'director',
    statement: 'I approve this purchase',
    outcome: 'approve',
    method: 'typed',
    name: 'Ingrid Soto',
    definitionVersion: at.instance().definitionVersion,
  })
  expect(signatures.approval.hash).toMatch(/^[0-9a-f]{64}$/)
  // It covers what the signer saw with the answers of the same completion, and
  // neither static text nor itself.
  expect(Object.keys(signatures.approval.covers)).toEqual([
    'item',
    'reason',
    'salary_note',
    'total',
  ])
  const [view] = at.read(INGRID).signatures ?? []
  expect(view).toMatchObject({ field: 'approval', state: 'valid', changed: [], signer: INGRID })
  expect(view.hash).toBe(signatures.approval.hash)
  expect(view).not.toHaveProperty('covers')
  expect(at.read(INGRID).values).not.toHaveProperty('approval')
})

test('FM-8 a value that changes after the signature shows, by field', () => {
  const at = waiting()
  at.complete(INGRID, 'approve', { approval: DRAWN })
  at.claim(MARA)
  at.back(MARA, 'manager')
  // Nothing changed yet, so the signature still holds.
  expect(at.read(INGRID).signatures?.[0].state).toBe('valid')
  at.claim(MARA)
  at.complete(MARA, 'approve', { total: 9900 })
  const [view] = at.read(INGRID).signatures ?? []
  expect(view).toMatchObject({
    state: 'changed',
    changed: [{ key: 'total', label: 'Total' }],
    strokes: DRAWN.drawn,
  })
  expect(view).not.toHaveProperty('otherChange')

  // The step asks for a new signature, and a new one stands.
  at.claim(INGRID)
  const refused = at.complete(INGRID, 'approve')
  expect(errorsOf(refused)).toEqual([
    { path: 'approval', message: expect.stringMatching(/new signature/) },
  ])
  expect(at.complete(INGRID, 'approve', { approval: { typed: 'Ingrid Soto' } })).toHaveProperty(
    'operation'
  )
  expect(at.read(INGRID).signatures?.[0]).toMatchObject({ state: 'valid', method: 'typed' })
  // The log keeps both (I4).
  expect(at.log().filter((event) => event.payload.signatures !== undefined)).toHaveLength(2)
})

test('FM-8 a signer who changes a covered field in the same act must sign that act', () => {
  const at = waiting()
  at.complete(INGRID, 'approve', { reason: 'Yes', approval: { typed: 'Ingrid Soto' } })
  at.claim(MARA)
  at.back(MARA, 'director')
  at.claim(INGRID)
  // The held signature would stand for the same answers, and not for new ones.
  expect(errorsOf(at.complete(INGRID, 'approve', { reason: 'Yes, twice' }))).toHaveLength(1)
  expect(at.complete(INGRID, 'approve', { reason: 'Yes' })).toHaveProperty('operation')
})

test('FM-8 AS-3 nobody signs for somebody else, also after a takeover', () => {
  const at = waiting()
  at.complete(INGRID, 'approve', { approval: { typed: 'Ingrid Soto' } })
  at.claim(MARA)
  at.back(MARA, 'director')
  at.claim(INGRID)
  const taken = at.post(JOAN, 'step.taken-over@1', {
    version: at.instance().version,
    reason: 'Ingrid is away',
  })
  expect(taken).toHaveProperty('operation')
  expect(errorsOf(at.complete(JOAN, 'approve'))).toEqual([
    { path: 'approval', message: 'needs your own signature' },
  ])
  // The person who holds the task signs, whatever name they write; the record names them.
  expect(at.complete(JOAN, 'approve', { approval: { typed: 'Ingrid Soto' } })).toHaveProperty(
    'operation'
  )
  expect(at.read(JOAN).signatures?.[0]).toMatchObject({ signer: JOAN, name: 'Ingrid Soto' })
})

test('FM-8 ID-2 a person who is not signed in cannot sign', () => {
  const at = waiting()
  const definition = parse(JSON.stringify(FILE))
  const step = definition.steps[2]
  const marks = { approval: { typed: 'Nobody' } }
  expect(() => signMarks(at.instance(), step, marks, undefined, 1)).toThrow(/signed-in person/)
  expect(() => signMarks(at.instance(), step, marks, '', 1)).toThrow(/signed-in person/)
})

test('FM-8 A9 a client cannot write a record, on any road', () => {
  const at = waiting()
  const forged = { signer: INGRID, at: 1, method: 'typed', name: 'Ingrid Soto', hash: 'x' }
  for (const value of [
    forged,
    'Ingrid Soto',
    true,
    null,
    { typed: 'Ingrid Soto', signer: SAM },
    { typed: 'Ingrid Soto', drawn: DRAWN.drawn },
    { drawn: '<svg onload=alert(1)>' },
  ]) {
    expect(errorsOf(at.complete(INGRID, 'approve', { approval: value as JsonValue }))).toEqual([
      { path: 'approval', message: expect.any(String) },
    ])
  }
  // The manager's form has no such field.
  const other = desk()
  other.start({ item: 'Case', total: 1 })
  other.claim(MARA)
  expect(other.complete(MARA, 'approve', { approval: { typed: 'Ingrid Soto' } })).toMatchObject({
    status: 409,
    error: expect.stringMatching(/not editable/),
  })
  // A draft takes none, at its start and in an edit.
  const draft = desk()
  const start = { flow: SLUG, values: { approval: forged } }
  expect(draft.post(SAM, 'instance.started@1', start)).toMatchObject({ status: 400 })
  draft.post(SAM, 'instance.started@1', { flow: SLUG, values: { item: 'Case' } })
  expect(draft.post(SAM, 'draft.edited@1', { values: { approval: forged } })).toMatchObject({
    status: 409,
    errors: [{ path: 'approval' }],
  })
})

test('FM-8 a value that an older form left at the key is never read as a signature', () => {
  const at = waiting()
  const log = at
    .log()
    .map((event) =>
      event.type === 'instance.started@1' || event.type === 'instance.submitted@1'
        ? change(event, 'values', { approval: { signer: INGRID, name: 'Ingrid Soto' } })
        : event
    )
  const view = at.read(INGRID, log)
  expect(view.values).not.toHaveProperty('approval')
  expect(view.signatures).toBeUndefined()
})

test('FM-8 a record that somebody edits in the database shows as changed', () => {
  const at = waiting()
  at.complete(INGRID, 'approve', { approval: { typed: 'Ingrid Soto' } })
  const signature = at.instance().signatures?.approval
  if (signature === undefined) throw new Error('not signed')
  for (const edit of [
    { signer: JOAN },
    { at: 2 },
    { name: 'Joan Reyes' },
    { statement: 'I approve everything' },
    { outcome: 'reject' },
    { method: 'drawn' as const },
    { step: 'manager' },
    { covers: { ...signature.covers, total: signature.covers.item } },
    { covers: {} },
    { hash: 'a'.repeat(64) },
  ]) {
    const held = { ...at.instance(), signatures: { approval: { ...signature, ...edit } } }
    expect(checkSignature(held, 'approval', held.signatures.approval).state).toBe('changed')
  }
  // The same record in another submission, or in another field, is not a signature there.
  const moved = { ...at.instance(), instanceId: 'i2' }
  expect(checkSignature(moved, 'approval', signature).state).toBe('changed')
  expect(checkSignature(at.instance(), 'other', signature).state).toBe('changed')
  // The form version is a part of it.
  const rebound = { ...at.instance(), definitionVersion: 'b'.repeat(64) }
  expect(checkSignature(rebound, 'approval', signature)).toMatchObject({
    state: 'changed',
    changed: [],
    formChanged: true,
  })
})

test('FM-8 I6 the hash does not depend on the order of the keys', () => {
  const at = waiting()
  at.complete(INGRID, 'approve', { approval: { typed: 'Ingrid Soto' } })
  // PostgreSQL returns the keys of a jsonb value in its own order.
  const log = at.log().map((event) => ({
    ...event,
    payload: reversed(event.payload as JsonValue) as Event['payload'],
  }))
  expect(at.read(INGRID, log).signatures?.[0].state).toBe('valid')
  expect(canonicalText({ b: [1, { d: null, c: 'x' }], a: 0.1 })).toBe(
    '{"a":0.1,"b":[1,{"c":"x","d":null}]}'
  )
})

test('FM-8 I8 FM-3 a reader learns nothing about a field that is hidden from them', () => {
  const at = waiting()
  at.complete(INGRID, 'approve', { approval: { typed: 'Ingrid Soto' } })
  // The rule of the step hides the private note from everyone but Ingrid.
  const [seen] = at.read(JOAN).signatures ?? []
  expect(seen).toMatchObject({ state: 'valid', signer: INGRID })
  expect(seen).not.toHaveProperty('hash')
  const log = at
    .log()
    .map((event) =>
      event.type === 'instance.submitted@1' ? change(event, 'values', { salary_note: 'x' }) : event
    )
  expect(at.read(INGRID, log).signatures?.[0].changed).toEqual([
    { key: 'salary_note', label: 'Private note' },
  ])
  expect(at.read(JOAN, log).signatures?.[0]).toMatchObject({
    state: 'changed',
    changed: [],
    otherChange: true,
  })
})

test('FM-8 S16 an undo of the completion takes the signature with it', () => {
  const at = waiting()
  at.complete(INGRID, 'approve', { approval: { typed: 'Ingrid Soto' } })
  const event = at.log().at(-1)
  expect(
    at.post(INGRID, 'event.undone@1', {
      version: at.instance().version,
      eventId: event?.seq,
      reason: 'Too early',
    })
  ).toHaveProperty('operation')
  expect(at.read(INGRID).signatures).toBeUndefined()
})

test('FM-8 the starter signs the request form when they send it', () => {
  const [request, ...rest] = FILE.steps
  const at = desk({
    ...FILE,
    steps: [
      {
        ...request,
        fields: [...(request.fields ?? []), { key: 'mine', control: 'signature', required: true }],
        editable: [...(request.editable ?? []), 'mine'],
      },
      ...rest,
    ],
  })
  at.post(SAM, 'instance.started@1', { flow: SLUG, values: { item: 'Case', total: 1 } })
  expect(errorsOf(at.post(SAM, 'instance.submitted@1', { version: 0 }))).toEqual([
    { path: 'mine', message: 'is required' },
  ])
  const values = { mine: { typed: 'Sam Okafor' } }
  expect(at.post(SAM, 'instance.submitted@1', { version: 0, values })).toHaveProperty('operation')
  // Without a statement or a label the meaning is the step's key.
  expect(at.read(SAM).signatures?.[0]).toMatchObject({ signer: SAM, statement: 'request' })
  at.claim(MARA)
  at.back(MARA, 'request')
  at.post(SAM, 'draft.edited@1', { values: { total: 2 } })
  expect(at.read(SAM).signatures?.[0].state).toBe('changed')
  expect(
    errorsOf(at.post(SAM, 'instance.submitted@1', { version: at.instance().version }))
  ).toHaveLength(1)
})

test('FM-8 a mark is a name or strokes inside the box, with strict limits', () => {
  expect(readMark({ typed: 'Sam' })).toEqual({ method: 'typed', name: 'Sam' })
  // A Persian name keeps its joiner; a text that would show backwards does not pass.
  expect(readMark({ typed: '\u0645\u06cc\u200c\u062e\u0648' })).toHaveProperty('name')
  for (const typed of [
    '',
    ' a ',
    'x'.repeat(121),
    'Sam\u202eKO',
    'Sam\nLee',
    'a\u0000b',
    'a\ud800',
  ])
    expect(readMark({ typed }), JSON.stringify(typed)).toBeTypeOf('string')
  expect(readMark(DRAWN)).toHaveProperty('strokes')
  const many = Array.from({ length: 65 }, () => [0, 0, 60, 60])
  const long = [Array.from({ length: 2402 }, (_, index) => index % 200)]
  for (const drawn of [
    [],
    [[]],
    [[1, 2]],
    [[0, 0, 50]],
    [[0, 0, 601, 10]],
    [[0, 0, 100, 201]],
    [[0, 0, -1, 10]],
    [[0, 0, 50.5, 10]],
    [['0', 0, 100, 10]],
    [[0, 0, Number.NaN, 10]],
    [[5, 5, 6, 6]],
    many,
    long,
    'M0 0L10 10',
  ])
    expect(readMark({ drawn }), JSON.stringify(drawn).slice(0, 40)).toBeTypeOf('string')
})

test('FM-8 I9 DF-1 the statement belongs to a signature and keeps its place in the file', () => {
  const file = serialize(parse(JSON.stringify(FILE)))
  expect(serialize(parse(file))).toBe(file)
  expect(file).toContain('"label": "Approval",\n          "statement": "I approve')
  const field = (body: object): string =>
    JSON.stringify({
      schemaVersion: 2,
      steps: [{ key: 's', targets: [], fields: [{ key: 'f', ...body }] }],
    })
  expect(() => parse(field({ control: 'text', statement: 'x' }))).toThrow(/only a signature/)
  expect(() => parse(field({ control: 'signature', statement: ' ' }))).toThrow(/statement/)
  expect(() => parse(field({ control: 'signature', statement: 'x'.repeat(501) }))).toThrow(/500/)
})

function change(event: Event, key: string, more: Record<string, JsonValue>): Event {
  const held = event.payload[key] as Record<string, JsonValue>
  return { ...event, payload: { ...event.payload, [key]: { ...held, ...more } } }
}

function reversed(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(reversed)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value as Record<string, JsonValue>)
      .reverse()
      .map(([key, entry]) => [key, reversed(entry)])
  )
}
