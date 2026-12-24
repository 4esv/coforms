import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import { apply, emptyState, type State } from '../engine/apply.js'
import type { Grant } from '../engine/authorize.js'
import {
  COMMENT_ADDED,
  COMMENT_CORRECTED,
  CORRECTION_MS,
  commentsOf,
  MENTION_EMAIL,
  unseenComments,
  visibleComments,
} from '../engine/comments.js'
import { parse } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { addGrant } from '../engine/grants.js'
import { instanceOf } from '../engine/instances.js'
import { readableLog } from '../engine/logRead.js'
import type { OperationDeps } from '../engine/operation.js'
import { outboxOfEvent } from '../engine/outbox.js'
import { readableEvents } from '../engine/readable.js'
import { timeline } from '../engine/timeline.js'
import {
  grantsFor,
  type IntentResult,
  resolveClientOperation,
  resolverFor,
} from '../server/intents.js'

// VT-8, A2, A8, I4, I5, I8, ADR 0019: the conversation on a submission, through
// the intents that the server resolves. Sam asks for a field trip; Okafor
// advises, Lee registers, Priya owns the flow and Dana administers.

const SLUG = 'field-trip'
const [SAM, OKAFOR, LEE, PRIYA, DANA, MALLORY] = [
  'user:sam',
  'user:okafor',
  'user:lee',
  'user:priya',
  'user:dana',
  'user:mallory',
]
const START = 1_800_000_000_000

const definition = parse(`{
  "schemaVersion": 2,
  "steps": [
    { "key": "request", "targets": [{ "starter": "starter" }],
      "fields": [{ "key": "cost", "control": "money", "label": "Cost" }] },
    { "key": "advisor", "targets": [{ "user": "user:okafor" }], "outcomes": ["approve", "send_back"],
      "fields": [{ "key": "cost", "control": "money", "label": "Cost", "editable": false }] },
    { "key": "registrar", "targets": [{ "user": "user:lee" }], "outcomes": ["approve"] }
  ]
}
`)

const GRANTS: readonly Grant[] = [
  { principal: SAM, scopes: ['instance.start'], resource: `flow:${SLUG}` },
  {
    principal: OKAFOR,
    scopes: ['step.outcome:approve', 'step.outcome:send_back'],
    resource: `flow:${SLUG}/step:advisor`,
  },
  { principal: LEE, scopes: ['step.outcome:approve'], resource: `flow:${SLUG}/step:registrar` },
  {
    principal: PRIYA,
    scopes: ['instance.read', 'instance.timeline', 'task.reassign'],
    resource: `flow:${SLUG}`,
  },
  { principal: DANA, scopes: ['org.grants'], resource: 'org' },
]

/** A server in memory: the log, a clock, and one post for each intent. */
class Desk {
  state: State
  now = START
  #id = 0

  constructor() {
    const deps: OperationDeps = { clock: () => this.now, ids: () => this.#next() }
    const pushed = push(createFlow(SLUG), definition, deps, DANA)
    const published = publish(pushed.flow, deps, DANA)
    this.state = apply(published.operation, apply(pushed.operation, emptyState))
    for (const grant of GRANTS) this.state = apply(addGrant(grant, DANA, deps), this.state)
    this.post(SAM, 'instance.started@1', { instanceId: 'trip', flow: SLUG, values: { cost: 40 } })
    this.post(SAM, 'instance.submitted@1', { instanceId: 'trip', version: 0, values: {} })
  }

  #next(): string {
    this.#id += 1
    return `op-${this.#id}`
  }

  try(
    actor: string,
    type: string,
    payload: Record<string, unknown>,
    id = this.#next()
  ): IntentResult {
    const principal = { id: actor, groups: [] }
    return resolveClientOperation(
      {
        log: this.state.log,
        principal,
        grants: grantsFor(this.state.log, principal),
        resolver: (starter, data) => resolverFor(starter, data, new Map(), new Map()),
        now: () => this.now,
      },
      { id, type, at: 1, payload: { instanceId: 'trip', ...payload } }
    )
  }

  post(actor: string, type: string, payload: Record<string, unknown>): string {
    const result = this.try(actor, type, payload)
    if (!('operation' in result)) throw new Error(result.error)
    this.state = apply(result.operation, this.state)
    return result.operation.id
  }

  say(actor: string, text: string, more: Record<string, unknown> = {}): string {
    this.now += 60_000
    return this.post(actor, COMMENT_ADDED, { text, ...more })
  }

  read(actor: string): readonly string[] {
    const instance = this.instance()
    const grants = grantsFor(this.state.log, { id: actor, groups: [] })
    return visibleComments(actor, instance, {
      flow: SLUG,
      definition,
      log: this.state.log,
      grants,
    }).map((comment) => comment.text)
  }

  instance() {
    const instance = instanceOf(this.state.log, 'trip')
    if (instance === undefined) throw new Error('no instance')
    return instance
  }
}

test('VT-8 a comment is attributed, in log order, on the server clock, and changes no version (I5)', () => {
  const desk = new Desk()
  const before = desk.instance()
  desk.say(OKAFOR, '  Which museum is this?  ', { about: { field: 'cost' } })
  desk.say(SAM, 'The science one.')
  const [first, second] = commentsOf(desk.state.log, 'trip')
  expect(first).toMatchObject({
    actor: OKAFOR,
    text: 'Which museum is this?',
    at: START + 60_000,
    about: { field: 'cost' },
    audience: 'everyone',
    mentions: [],
  })
  expect(second.seq).toBeGreaterThan(first.seq)
  expect(desk.instance()).toEqual(before)
  // The approval from the view before the comments still lands.
  desk.post(OKAFOR, 'step.claimed@1', { expectedVersion: before.version })
})

test('VT-8 I8 a comment for the people who decide is absent for the starter in every read', () => {
  const desk = new Desk()
  desk.say(OKAFOR, 'Is 40 usual for a day out?', { audience: 'deciders' })
  for (const reader of [OKAFOR, LEE, PRIYA])
    expect(desk.read(reader)).toHaveLength(reader === LEE ? 0 : 1)
  expect(desk.read(SAM)).toEqual([])
  const { log } = desk.state
  const typesFor = (actor: string) =>
    readableLog(log, actor, { grants: grantsFor(log, { id: actor, groups: [] }) }).map(
      (event) => event.type
    )
  expect(typesFor(SAM)).not.toContain(COMMENT_ADDED)
  expect(typesFor(DANA)).toContain(COMMENT_ADDED)
  const grantsOfSam = grantsFor(log, { id: SAM, groups: [] })
  // An administrator who started it does not read it either.
  const asAdmin = [...grantsOfSam, { principal: SAM, scopes: ['org.grants'], resource: 'org' }]
  expect(readableLog(log, SAM, { grants: asAdmin }).map((event) => event.type)).not.toContain(
    COMMENT_ADDED
  )
  expect(
    timeline(readableEvents(log, SAM, log, asAdmin)).some((entry) => entry.audience !== undefined)
  ).toBe(false)
  expect(timeline(log).findLast((entry) => entry.type === COMMENT_ADDED)).toMatchObject({
    comment: 'Is 40 usual for a day out?',
    audience: 'deciders',
  })
})

test('VT-8 the starter may not write to the people who decide, and an answer stays in its thread', () => {
  const desk = new Desk()
  expect(desk.try(SAM, COMMENT_ADDED, { text: 'Psst', audience: 'deciders' })).toMatchObject({
    status: 403,
  })
  const aside = desk.say(OKAFOR, 'Lee pushed back on this last year.', { audience: 'deciders' })
  // The starter does not learn that it exists.
  expect(desk.try(SAM, COMMENT_ADDED, { text: 'What?', replyTo: aside })).toMatchObject({
    status: 400,
    error: 'the submission has no comment to answer with that id',
  })
  expect(
    desk.try(PRIYA, COMMENT_ADDED, { text: 'Did they?', replyTo: aside, audience: 'everyone' })
  ).toMatchObject({ status: 400 })
  const answer = desk.say(PRIYA, 'They did.', { replyTo: aside })
  desk.say(OKAFOR, 'Then I will ask.', { replyTo: answer })
  const thread = commentsOf(desk.state.log, 'trip')
  expect(thread.map((comment) => comment.audience)).toEqual(['deciders', 'deciders', 'deciders'])
  expect(thread.map((comment) => comment.replyTo)).toEqual([undefined, aside, aside])
})

test('VT-8 I2 a mention reaches one person once, and a person who may not read is refused by name', () => {
  const desk = new Desk()
  desk.say(SAM, '@Okafor the bus is included.', { mentions: [OKAFOR, OKAFOR, SAM] })
  const event = desk.state.log[desk.state.log.length - 1]
  expect(outboxOfEvent(event)).toEqual([
    {
      operation: MENTION_EMAIL,
      target: 'connector-smtp',
      payload: expect.objectContaining({
        to: OKAFOR,
        actor: SAM,
        comment: '@Okafor the bus is included.',
      }),
    },
  ])
  const size = desk.state.log.length
  for (const stranger of [MALLORY, LEE]) {
    expect(desk.try(SAM, COMMENT_ADDED, { text: 'Look', mentions: [stranger] })).toMatchObject({
      status: 400,
      error: expect.stringContaining(`${stranger} may not read this submission`),
    })
  }
  expect(
    desk.try(OKAFOR, COMMENT_ADDED, { text: 'Look', audience: 'deciders', mentions: [SAM] })
  ).toMatchObject({
    status: 400,
    error: expect.stringContaining('does not decide on this submission'),
  })
  expect(desk.state.log).toHaveLength(size)
})

test('VT-8 I8 a person who may not read the submission cannot comment, and a draft is private', () => {
  const desk = new Desk()
  expect(desk.try(MALLORY, COMMENT_ADDED, { text: 'Hello' })).toMatchObject({ status: 403 })
  desk.post(OKAFOR, 'step.claimed@1', { expectedVersion: 1 })
  desk.post(OKAFOR, 'step.sent-back@1', { to: 'request', comment: 'Add the bus.', version: 2 })
  expect(desk.try(OKAFOR, COMMENT_ADDED, { text: 'And lunch' })).toMatchObject({ status: 403 })
  desk.say(SAM, 'Lunch is packed.')
})

test('VT-8 A2 I4 an author corrects a comment for a while and the first text stays readable', () => {
  const desk = new Desk()
  const id = desk.say(SAM, 'It costs 40 euro.')
  expect(desk.try(OKAFOR, COMMENT_CORRECTED, { corrects: id, text: 'No' })).toMatchObject({
    status: 403,
  })
  desk.now += CORRECTION_MS
  desk.post(SAM, COMMENT_CORRECTED, { corrects: id, text: 'It costs 40 pounds.' })
  expect(commentsOf(desk.state.log, 'trip')).toMatchObject([
    { id, text: 'It costs 40 pounds.', original: 'It costs 40 euro.', correctedAt: desk.now },
  ])
  desk.now += 1
  expect(desk.try(SAM, COMMENT_CORRECTED, { corrects: id, text: 'Free' })).toMatchObject({
    status: 409,
  })
})

test('VT-8 a comment is allowed after the end, and cannot be undone as an action', () => {
  const desk = new Desk()
  desk.post(SAM, 'instance.withdrawn@1', { reason: 'Rain', version: 1 })
  desk.say(OKAFOR, 'Try again in May.')
  const { seq } = commentsOf(desk.state.log, 'trip')[0]
  expect(
    desk.try(OKAFOR, 'event.undone@1', { eventId: seq, reason: 'Oops', version: 2 })
  ).toMatchObject({ status: 409 })
})

test('VT-8 refuses an empty or a long text, an unknown field and a malformed intent', () => {
  const desk = new Desk()
  for (const payload of [
    { text: '   ' },
    { text: 'x'.repeat(4001) },
    { text: 'Hm', about: { field: 'colour' } },
    { text: 'Hm', about: { field: 'cost', step: 'advisor' } },
    { text: 'Hm', audience: 'friends' },
    { text: 'Hm', mentions: 'user:okafor' },
    { text: 'Hm', outbox: [] },
  ]) {
    expect(desk.try(SAM, COMMENT_ADDED, payload), JSON.stringify(payload)).toMatchObject({
      status: 400,
    })
  }
})

test('VT-8 A4 only a person who takes part has unread comments, and never their own', () => {
  const desk = new Desk()
  desk.say(OKAFOR, 'One')
  desk.say(SAM, 'Two')
  desk.say(OKAFOR, 'Three')
  const comments = commentsOf(desk.state.log, 'trip')
  const unseen = (actor: string, seen = 0) => unseenComments(actor, desk.instance(), comments, seen)
  expect(unseen(SAM)).toBe(1)
  expect(unseen(SAM, comments[2].seq)).toBe(0)
  expect(unseen(OKAFOR)).toBe(0)
  expect(unseen(PRIYA), 'a flow owner who said nothing is not told').toBe(0)
})

test('VT-8 the published schemas describe the events as the engine writes them (DF-1)', () => {
  const desk = new Desk()
  const id = desk.say(OKAFOR, 'Why @Priya?', {
    audience: 'deciders',
    mentions: [PRIYA],
    about: { step: 'advisor' },
  })
  desk.say(PRIYA, 'Because.', { replyTo: id })
  desk.post(OKAFOR, COMMENT_CORRECTED, { corrects: id, text: 'Why?' })
  const ajv = new Ajv2020({ strict: false })
  let checked = 0
  for (const type of [COMMENT_ADDED, COMMENT_CORRECTED]) {
    const file = join(import.meta.dirname, '..', 'schemas/events', `${type}.json`)
    const validate = ajv.compile(JSON.parse(readFileSync(file, 'utf8')))
    for (const event of desk.state.log.filter((entry) => entry.type === type)) {
      expect(validate(event.payload), JSON.stringify(validate.errors)).toBe(true)
      checked += 1
    }
  }
  expect(checked).toBe(3)
})
