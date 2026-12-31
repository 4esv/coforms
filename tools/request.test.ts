import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import type { Grant } from '../engine/authorize.js'
import { type FlowDefinition, parse, serialize } from '../engine/definition.js'
import { classifyChange } from '../engine/edit.js'
import type { Event } from '../engine/operation.js'
import {
  amountOf,
  emailAnswers,
  requestNumber,
  requestNumbers,
  requestOrdinal,
  subjectOf,
} from '../engine/request.js'
import { resolveIntent } from '../engine/submission.js'

// VT-7, DF-1, DF-4, FM-3, I4, I8, ADR 0026: the number and the subject of a request.

const document = (title?: string): string =>
  JSON.stringify({
    schemaVersion: 2,
    ...(title === undefined ? {} : { title }),
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [
          { key: 'days', control: 'number' },
          { key: 'destination', control: 'text' },
          { key: 'cover', control: 'user' },
          { key: 'medical', control: 'text' },
        ],
        rules: [
          {
            when: { '!=': [{ var: 'context.user' }, 'sam'] },
            effect: 'hide',
            targets: ['medical'],
          },
        ],
      },
      {
        key: 'review',
        targets: [{ user: 'okafor' }],
        fields: [{ key: 'verdict', control: 'text' }],
        outcomes: ['approve'],
      },
    ],
  })

const flow = (title?: string): FlowDefinition => parse(document(title))
const values = { days: 3, destination: '  Leeds\nand York ', cover: 'ana', medical: 'surgery' }
/** Reads every request of the flow, and so every step of it (ADR 0021). */
const whole: readonly Grant[] = [
  { principal: 'okafor', scopes: ['instance.read'], resource: 'flow:travel' },
]
const subject = (
  title: string | undefined,
  reader = 'okafor',
  answers = values,
  { grants = whole, reached = ['request'] }: { grants?: readonly Grant[]; reached?: string[] } = {}
): string =>
  subjectOf(reader, {
    instance: {
      instanceId: 'i',
      definitionVersion: 'v',
      starter: 'sam',
      submitted: true,
      assignees: [{ step: 'review', target: { user: 'lee' }, members: ['lee'] }],
      connectorCalls: [],
      values: answers,
    },
    context: { flow: 'travel', definition: flow(title), log: [], grants },
    form: 'Travel request',
    reached,
    nameOf: (id) => (id === 'ana' ? 'Ana Ruiz' : undefined),
  })

test('ADR 0026 I4 the number counts the starts on the log and leads back to one of them', () => {
  const start = (seq: number, instanceId: string): Event => ({
    seq,
    operationId: `op-${seq}`,
    type: 'instance.started@1',
    at: 0,
    payload: { instanceId },
  })
  const log = [start(3, 'b'), { ...start(4, 'b'), type: 'step.claimed@1' }, start(9, 'a')]
  expect([...requestNumbers(log)]).toEqual([
    ['b', 'REQ-1001'],
    ['a', 'REQ-1002'],
  ])
  expect(requestOrdinal(requestNumber(42))).toBe(42)
  expect(requestOrdinal(' req-1042 ')).toBe(42)
  for (const text of ['REQ-1000', 'REQ-', '1042', 'REQ-1042x', 'instance-1']) {
    expect(requestOrdinal(text), text).toBeUndefined()
  }
})

test('ADR 0026 no client may start a request whose id looks like a number', () => {
  const intent = (instanceId: string) =>
    resolveIntent(
      [],
      {
        id: 'op',
        type: 'instance.started@1',
        at: 0,
        payload: { flow: 'travel', instanceId, values: {} },
      },
      () => []
    )
  expect(() => intent('REQ-1042')).toThrow(/may not look like a request number/)
})

test('FM-3 the template names the subject, and a hidden answer never shows in it', () => {
  expect(subject('Travel to {destination} for {days} days')).toBe(
    'Travel to Leeds and York for 3 days'
  )
  expect(subject('{cover} covers')).toBe('Ana Ruiz covers')
  expect(subject('{medical}')).toBe('Travel request')
  expect(subject('{medical}', 'sam')).toBe('surgery')
  expect(subject('Travel: {destination} {medical}')).toBe('Travel: Leeds and York')
  expect(subject('Travel to {destination}', 'okafor', { ...values, destination: '' })).toBe(
    'Travel request'
  )
  expect([
    ...subject('{destination}', 'sam', { ...values, destination: 'x'.repeat(500) }),
  ]).toHaveLength(80)
  // An answer of a step that the request has not reached says nothing yet.
  expect(subject('{verdict}', 'sam', { ...values, verdict: 'yes' } as typeof values)).toBe(
    'Travel request'
  )
})

test('ADR 0021 I8 a subject holds only the answers of the steps that are the reader’s own', () => {
  const answers = { ...values, verdict: 'refuse it' } as typeof values
  const reached = ['request', 'review']
  const seen = (title: string, reader: string) =>
    subject(title, reader, answers, { grants: [], reached })
  expect(subject('{verdict}', 'okafor', answers, { reached })).toBe('refuse it')
  // The starter has the request form, the reviewer has the review, and nobody else has a step.
  expect(seen('{destination}: {verdict}', 'sam')).toBe('Leeds and York:')
  expect(seen('{destination}: {verdict}', 'lee')).toBe(': refuse it')
  expect(seen('{destination}', 'lee')).toBe('Travel request')
  expect(seen('{destination}: {verdict}', 'zoe')).toBe('Travel request')
})

test('FM-3 without a template the form and the first text answer make the subject', () => {
  expect(subject(undefined)).toBe('Travel request: Leeds and York')
  expect(subject(undefined, 'okafor', { ...values, destination: '' })).toBe('Travel request')
  expect(subject(undefined, 'sam', { ...values, destination: '' })).toBe('Travel request: surgery')
})

test('DF-1 DF-4 DF-5 the title is a compatible addition with a canonical place', () => {
  const file = serialize(flow('Travel to {destination}'))
  expect(serialize(parse(file))).toBe(file)
  expect(Object.keys(JSON.parse(file))).toEqual(['schemaVersion', 'title', 'steps'])
  expect(flow().title).toBeUndefined()
  const schema = JSON.parse(
    readFileSync(join(import.meta.dirname, '..', 'schemas', 'flow', 'v2.json'), 'utf8')
  )
  const validate = new Ajv2020({ allowUnionTypes: true }).compile(schema)
  expect(validate(JSON.parse(file)), JSON.stringify(validate.errors)).toBe(true)
  for (const title of ['{nowhere}', 'To {destination', ' ', 'x'.repeat(201)]) {
    expect(() => flow(title), title).toThrow(/title/)
  }
  expect(classifyChange(flow(), flow('{destination}'))).toEqual([
    {
      class: 'edit',
      message: 'the subject of a request changed',
      path: '/title',
      after: '{destination}',
    },
  ])
})

test('SE-2 I8 ADR 0034 an email holds the answers that the form names and the reader sees', () => {
  const definition = parse(
    JSON.stringify({
      ...JSON.parse(document()),
      emailFields: ['days', 'cover', 'medical', 'verdict'],
    })
  )
  const answersFor = (reader: string, grants: readonly Grant[]) =>
    emailAnswers(reader, {
      instance: {
        instanceId: 'i',
        definitionVersion: 'v',
        starter: 'sam',
        submitted: true,
        values: { ...values, verdict: 'Fine' },
        assignees: [{ step: 'review', target: { user: 'okafor' }, members: ['okafor'] }],
        connectorCalls: [],
      },
      context: { flow: 'travel', definition, log: [], grants },
      reached: ['request'],
      nameOf: () => 'Ana Lima',
    })
  // The medical answer is hidden from everybody but Sam, and the verdict is not reached.
  expect(answersFor('sam', [])).toEqual([
    ['Days', '3'],
    ['Cover', 'Ana Lima'],
    ['Medical', 'surgery'],
  ])
  expect(answersFor('okafor', whole)).toEqual([
    ['Days', '3'],
    ['Cover', 'Ana Lima'],
  ])
  // An assignee whose step shows none of them gets none.
  expect(answersFor('okafor', [])).toEqual([])
})

test('SE-2 DF-4 the answers of an email are a part of the definition that a push checks', () => {
  const withFields = (emailFields: unknown): string =>
    JSON.stringify({ ...JSON.parse(document()), emailFields })
  const definition = parse(withFields(['days']))
  expect(definition.emailFields).toEqual(['days'])
  expect(parse(serialize(definition))).toEqual(definition)
  for (const [refused, reason] of [
    [[], /1 to 6 fields/],
    [['dayz'], /dayz, which no step has/],
    [['days', 'days'], /twice/],
  ] as const) {
    expect(() => parse(withFields(refused))).toThrow(reason)
  }
  // It lets an answer leave the product, so it needs the right to build the form.
  expect(classifyChange(parse(document()), definition)).toMatchObject([
    { class: 'structural', path: '/emailFields', after: ['days'] },
  ])
})

test('FM-1 VT-1 VT-7 the amount of a request is the largest one that its reader has', () => {
  const money = (key: string, currency?: string) => ({
    key,
    control: 'money',
    ...(currency === undefined ? {} : { currency }),
  })
  const definition = parse(
    JSON.stringify({
      schemaVersion: 2,
      steps: [
        {
          key: 'request',
          targets: [{ starter: 'starter' }],
          fields: [
            money('fare', 'USD'),
            money('total', 'USD'),
            { key: 'miles', control: 'number' },
          ],
        },
        { key: 'review', targets: [{ user: 'okafor' }], fields: [money('granted')] },
      ],
    })
  )
  // A total is never less than its parts, and a number that is no amount does not count.
  expect(amountOf(definition, { fare: 165, total: 539, miles: 9000 })).toEqual({
    value: 539,
    currency: 'USD',
  })
  expect(amountOf(definition, { granted: 40 })).toEqual({ value: 40 })
  // Nothing to say: no answer, none that the reader may see, or an amount of nothing.
  expect(amountOf(definition, { miles: 9000 })).toBeUndefined()
  expect(amountOf(definition, { total: 0, fare: null })).toBeUndefined()
})
