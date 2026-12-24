import { expect, test } from 'vitest'
import { compileRules } from '../engine/compile.js'
import { parse, serialize } from '../engine/definition.js'
import { evaluateRules } from '../engine/rules.js'
import { loadSandbox } from '../engine/sandbox.js'
import { defineCases, defineFlow, type FlowValues } from '../sdk/index.js'

// DX-5, DF-1, DF-4, FM-5, I9: a flow in TypeScript. `defineFlow` gives the
// definition that the canonical file holds, and its types refuse a name that
// the flow does not have. `tsc` checks the types: each `@ts-expect-error`
// below fails the type check when the mistake under it is allowed.

const flow = defineFlow({
  undoHours: 48,
  finalStep: 'approval',
  fields: {
    city: { control: 'text', label: 'City', required: true, default: 'Oslo' },
    cost: { control: 'money', required: true },
    pays: { control: 'radio', options: ['card', 'claim'] },
    guide: { control: 'user' },
    info: { control: 'static', label: 'Read this first' },
    note: { control: 'text', required: true },
  },
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      sections: [{ key: 'trip', fields: ['info', 'city', 'cost', 'pays', 'guide'] }],
      rules: [
        { when: (data) => data.cost > 100, effect: 'require', targets: ['pays'] },
        {
          when: {
            and: [
              { '==': [{ var: 'pays' }, 'card'] },
              {
                label: 'the trip is on a weekday',
                test: (data, context) => {
                  const day = data.city.length % 7
                  return day < 5 && context.step === 'request'
                },
              },
            ],
          },
          effect: 'collapse',
          targets: ['section:trip'],
        },
      ],
    },
    {
      key: 'approval',
      targets: [{ field: 'guide' }, { 'manager-of': 'starter' }],
      fields: ['city', 'cost', 'note'],
      editable: ['note'],
      outcomes: ['approve', 'reject'],
      skipWhen: { '<': [{ var: 'cost' }, 50] },
    },
  ],
})

test('DX-5 defineFlow gives the definition of a canonical file (DF-4, I9)', () => {
  const text = serialize(flow)
  expect(serialize(parse(text))).toBe(text)
  expect(JSON.parse(text)).toMatchObject({ schemaVersion: 2, undoHours: 48, finalStep: 'approval' })
  expect(flow.steps[0].sections?.[0].fields[1]).toEqual({
    key: 'city',
    control: 'text',
    label: 'City',
    required: true,
    default: 'Oslo',
  })
})

test('DX-5 a step that only shows a field does not ask for it again', () => {
  expect(flow.steps[1].fields).toEqual([
    { key: 'city', control: 'text', label: 'City' },
    { key: 'cost', control: 'money' },
    { key: 'note', control: 'text', required: true },
  ])
})

test('#296 a rule as a function becomes the ts node a person would write, and runs', async () => {
  await loadSandbox()
  const [first, second] = flow.steps[0].rules ?? []
  expect(first.when).toEqual({ ts: 'data.cost > 100' })
  const node = (second.when as { and: { ts: string; label: string }[] }).and[1]
  expect(node.label).toBe('the trip is on a weekday')
  expect(node.ts).toMatch(/^const day = data\.city\.length % 7\s*;?\nreturn day < 5/)

  const [step] = compileRules(flow).steps
  const on = evaluateRules(step, { city: 'Oslo', cost: 300, pays: 'card' }, 'ana')
  expect(on.fields.pays.required).toBe(true)
  expect(on.sections.trip.collapsed).toBe(true)
  const off = evaluateRules(step, { city: 'Bergen', cost: 20, pays: 'card' }, 'ana')
  expect(off.fields.pays.required).toBe(false)
  expect(off.sections.trip.collapsed).toBe(false)
})

test('#296 a function with names of its own is called with the data and the context', async () => {
  await loadSandbox()
  const built = defineFlow({
    fields: { cost: { control: 'money' }, note: { control: 'text' } },
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: ['cost', 'note'],
        rules: [
          { when: ({ cost = 0 }) => cost > 1, effect: 'require', targets: ['note'] },
          {
            when: {
              label: 'as a method',
              test(values) {
                return values.cost === 9
              },
            },
            effect: 'lock',
            targets: ['note'],
          },
        ],
      },
    ],
  })
  const [step] = compileRules(built).steps
  expect(evaluateRules(step, { cost: 9 }, 'ana').fields.note).toMatchObject({
    required: true,
    locked: true,
  })
  expect(evaluateRules(step, { cost: 0 }, 'ana').fields.note).toMatchObject({
    required: false,
    locked: false,
  })
})

test('DX-5 a step that names a field the flow does not have is refused when the file runs', () => {
  expect(() =>
    defineFlow({
      fields: { cost: { control: 'money' } },
      // @ts-expect-error the flow has no field cots
      steps: [{ key: 'request', targets: [{ starter: 'starter' }], fields: ['cots'] }],
    })
  ).toThrow('step request names the field cots, which the flow does not have')
})

test('DX-5 the types refuse what the flow does not have', () => {
  const people = [{ starter: 'starter' }] as const
  const fields = { cost: { control: 'money' }, city: { control: 'text' } } as const
  const wrong = [
    () =>
      defineFlow({
        fields,
        steps: [
          {
            key: 'request',
            targets: people,
            fields: ['cost'],
            // @ts-expect-error a condition reads a field that is not there
            skipWhen: { '>': [{ var: 'cots' }, 1] },
          },
        ],
      }),
    () =>
      defineFlow({
        fields,
        steps: [
          {
            key: 'request',
            targets: people,
            fields: ['cost'],
            // @ts-expect-error a skip condition belongs to no person
            skipWhen: { '==': [{ var: 'context.user' }, 'ana'] },
          },
        ],
      }),
    () =>
      defineFlow({
        fields,
        steps: [
          {
            key: 'request',
            targets: people,
            fields: ['cost'],
            // @ts-expect-error a visibility list names a field that is not there
            visible: ['cots'],
          },
        ],
      }),
    () =>
      defineFlow({
        fields,
        // @ts-expect-error a target reads a person from a field that holds none
        steps: [{ key: 'request', targets: [{ field: 'city' }], fields: ['cost'] }],
      }),
    () =>
      defineFlow({
        fields,
        steps: [
          {
            key: 'request',
            targets: people,
            fields: ['cost'],
            // @ts-expect-error a rule compares money with a method of text
            rules: [{ when: (data) => data.cost.length > 2, effect: 'lock', targets: ['cost'] }],
          },
        ],
      }),
    () =>
      defineFlow({
        // @ts-expect-error there is no such control
        fields: { cost: { control: 'cash' } },
        steps: [{ key: 'request', targets: people, fields: ['cost'] }],
      }),
    () =>
      defineFlow({
        // @ts-expect-error a setting of a field is misspelled
        fields: { cost: { control: 'money', requird: true } },
        steps: [{ key: 'request', targets: people, fields: ['cost'] }],
      }),
    () =>
      defineFlow({
        fields,
        steps: [{ key: 'request', targets: people, fields: ['cost'] }],
        // @ts-expect-error the flow has no step approval
        finalStep: 'approval',
      }),
    () =>
      defineCases(flow, {
        starter: 'ana',
        // @ts-expect-error cash is not an option of pays
        data: { pays: 'cash' },
        // @ts-expect-error the flow has no step finance
        cases: [{ name: 'a', expect: { at: 'finance' } }],
      }),
  ]
  expect(wrong).toHaveLength(9)
})

test('DX-5 FlowValues has the type of each control', () => {
  const values: FlowValues<typeof flow> = { city: 'Oslo', cost: 3, note: 'ok', pays: 'claim' }
  // @ts-expect-error cost is a number
  const wrong: FlowValues<typeof flow> = { city: 'Oslo', cost: '3', note: 'ok' }
  expect([values.cost, wrong.cost]).toEqual([3, '3'])
})
