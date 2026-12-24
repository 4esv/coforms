import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import { type FlowDefinition, parse, serialize } from '../engine/definition.js'
import { classifyChange } from '../engine/edit.js'
import { contentHash } from '../engine/instance.js'
import { keyWords, outcomeName, stepName } from '../engine/labels.js'
import { FLOWS, type FlowKey } from '../server/demo/flows/index.js'
import { labelled } from '../server/demo/labels.js'
import { type Cast, PEOPLE } from '../server/demo/people.js'
import { renderMail } from '../server/mail.js'

// DF-1, DF-4, DF-5, FM-1, SE-2, I9, ADR 0032: the words of a form.

const schema = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'schemas', 'flow', 'v2.json'), 'utf8')
)
const valid = new Ajv2020({ strict: false }).compile(schema)

const FILE = {
  schemaVersion: 2,
  description: 'Buy equipment or a service.',
  category: 'Finance',
  steps: [
    {
      key: 'request',
      label: 'Request',
      targets: [{ starter: 'starter' }],
      sections: [
        {
          key: 'about',
          label: 'About the purchase',
          fields: [{ key: 'total', control: 'money', label: 'Total', help: 'With tax.' }],
        },
      ],
    },
    {
      key: 'dept-approval',
      label: 'Department approval',
      targets: [{ user: 'u' }],
      outcomes: ['approve', 'send_back'],
      outcomeLabels: { send_back: 'Return for changes' },
    },
  ],
}

test('DF-4 I9 the labels go through the file and the schema unchanged', () => {
  const text = `${JSON.stringify(FILE, null, 2)}\n`
  expect(serialize(parse(text))).toBe(text)
  expect(valid(FILE), JSON.stringify(valid.errors)).toBe(true)
  // The order of the outcomes orders their labels, so one definition has one text.
  const [, step] = FILE.steps
  const turned = {
    ...step,
    outcomeLabels: { send_back: 'Return for changes', approve: 'Agree' },
  }
  const parsed = parse(JSON.stringify({ ...FILE, steps: [FILE.steps[0], turned] }))
  expect(Object.keys(parsed.steps[1]?.outcomeLabels ?? {})).toEqual(['approve', 'send_back'])
})

test('DF-1 a label that says nothing, or names no outcome, is refused', () => {
  const [request, approval] = FILE.steps
  const refusal = (change: object) => () =>
    parse(JSON.stringify({ ...FILE, steps: [request, { ...approval, ...change }] }))
  expect(refusal({ label: ' ' })).toThrow('the label of step dept-approval')
  expect(refusal({ label: 'x'.repeat(81) })).toThrow('1 to 80')
  expect(refusal({ outcomeLabels: { reject: 'No' } })).toThrow('names reject')
  expect(refusal({ outcomeLabels: { approve: 3 } })).toThrow('the label of outcome approve')
  expect(() => parse(JSON.stringify({ ...FILE, description: '' }))).toThrow('description')
})

test('DF-5 a changed label is an edit, and needs no right to build', () => {
  const next = structuredClone(FILE)
  next.description = 'Buy something.'
  next.category = 'Procurement'
  for (const step of next.steps) step.label += ' step'
  const [section] = next.steps[0]?.sections ?? []
  if (section?.fields[0] === undefined) throw new Error('no field')
  section.label = 'Purchase'
  section.fields[0].help = 'With tax and freight.'
  const changes = classifyChange(parse(JSON.stringify(FILE)), parse(JSON.stringify(next)))
  expect(changes.map(({ path }) => path)).toEqual([
    '/description',
    '/category',
    '/steps/request/label',
    '/steps/request/sections/about/label',
    '/steps/request/sections/about/fields/total/help',
    '/steps/dept-approval/label',
  ])
  expect(new Set(changes.map((change) => change.class))).toEqual(new Set(['edit']))
})

test('ADR 0032 a key stands in where there is no label', () => {
  expect(stepName({ key: 'dept-chair' })).toBe('Dept chair')
  expect(outcomeName({ key: 'x', outcomeLabels: { ok: 'Fine' } }, 'ok')).toBe('Fine')
  expect(outcomeName(undefined, 'send_back')).toBe('Send back')
  expect(outcomeName({ key: 'x', outcomeLabels: {} }, 'constructor')).toBe('Constructor')
  expect(keyWords('_')).toBe('_')
})

test('SE-2 an email names the step and the answers as the form does', () => {
  const { subject, text } = renderMail(
    {
      id: 'm',
      effect: 'send-assignment',
      recipient: 'a@example.org',
      instanceId: 'i1',
      flowSlug: 'purchase',
      payload: { step: 'dept-approval' },
      facts: {
        form: 'Purchase',
        step: 'Department approval',
        outcomes: ['approve', 'send_back'],
        outcomeLabels: { send_back: 'Return for changes' },
      },
    },
    { publicUrl: 'https://forms.example.org', timeZone: 'UTC', now: 0 }
  )
  expect(subject).toBe('Approval needed: Purchase')
  expect(text).toContain('Department approval')
  expect(text).toContain('Approve or Return for changes')
})

const names = Object.fromEntries(PEOPLE.map((person) => [person.key, person.key]))
const CAST = {
  user: (key: string) => names[key],
  team: (key: string) => key,
  group: (key: string) => key,
} as unknown as Cast

test('DE-4 the forms of the demo have a label everywhere and help where it helps', () => {
  let helps = 0
  for (const [key, flow] of Object.entries(FLOWS)) {
    const definition = labelled(key as FlowKey, flow.definition(CAST))
    expect(valid(definition), `${key} ${JSON.stringify(valid.errors)}`).toBe(true)
    const read = parse(JSON.stringify(definition))
    expect(read.category, key).toBeDefined()
    const helped: string[] = []
    for (const step of read.steps) {
      expect(step.label, `${key} ${step.key}`).toBeDefined()
      expect(Object.keys(step.outcomeLabels ?? {})).toEqual(step.outcomes ?? [])
      for (const section of step.sections ?? []) {
        expect(section.label).toBeDefined()
        helped.push(...section.fields.flatMap((field) => field.help ?? []))
      }
    }
    helps += helped.length
  }
  expect(helps).toBeGreaterThan(9)
})

test('DF-2 the hash of a version is the same after a database put its keys in another order', () => {
  // PostgreSQL keeps `jsonb` with its keys sorted by length, so a version that
  // is read back has another order than the version that was published.
  const reordered = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(reordered)
    if (typeof value !== 'object' || value === null) return value
    const entries = Object.entries(value).sort(
      ([a], [b]) => a.length - b.length || (a < b ? -1 : 1)
    )
    return Object.fromEntries(entries.map(([key, each]) => [key, reordered(each)]))
  }
  for (const [key, flow] of Object.entries(FLOWS)) {
    const definition = labelled(key as FlowKey, flow.definition(CAST))
    const back = reordered(definition) as FlowDefinition
    expect(contentHash(back), key).toBe(contentHash(definition))
  }
})
