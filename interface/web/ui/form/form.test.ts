// The form while somebody fills it in (FM-2, FM-4): rules, what is missing, the
// words of a wrong value, the rows and the steps ahead.

import { expect, test } from 'vitest'
import { travel } from '../../../../server/demo/flows/travel.js'
import type { FormField } from '../../../app/form.js'
import {
  answered,
  checkField,
  checkForm,
  evaluate,
  formState,
  missingWords,
  readByRules,
  routeAhead,
} from './model.js'
import { columnsOf, filledRows, labelledColumns, rowsOf, totalIsStated, totalsOf } from './rows.js'

const definition = travel.definition({
  user: (key: string) => key,
  team: (key: string) => key,
} as never) as unknown as Record<string, unknown>

const keysOf = (state: ReturnType<typeof formState>) => state.fields.map((field) => field.key)

test('FM-2 a rule hides, shows and requires while the answers change', () => {
  const home = formState(definition, 'request', { region: 'Domestic', total: 500 })
  expect(keysOf(home)).not.toContain('country')
  expect(home.sections.map((section) => section.key)).toEqual(['trip', 'estimated_cost'])
  expect(home.required).not.toContain('itinerary')

  const abroad = formState(definition, 'request', { region: 'International', total: 2500 })
  expect(keysOf(abroad)).toContain('country')
  expect(abroad.required).toEqual(
    expect.arrayContaining(['country', 'carries_equipment', 'itinerary'])
  )
  expect(abroad.missing).toContain('country')
  const help = (state: typeof abroad, key: string) =>
    state.fields.find((field) => field.key === key)?.help ?? ''
  const says = /Required because of your other answers\.$/
  expect(help(abroad, 'itinerary'), 'it stood there and is required now').toMatch(says)
  expect(help(home, 'itinerary')).not.toMatch(says)
  expect(help(abroad, 'country'), 'it came with the answer').not.toMatch(says)
})

test('a hidden field is never missing, and an empty form counts what it asks', () => {
  const state = formState(definition, 'request', {})
  expect(state.missing).not.toContain('country')
  expect(state.sections[0]).toMatchObject({ key: 'trip', title: 'Trip', answered: 0 })
})

test('every field of the request form is open when the definition names none', () => {
  const plain = {
    schemaVersion: 2,
    steps: [
      { key: 'ask', targets: [], fields: [{ key: 'why', control: 'text' }] },
      { key: 'check', targets: [], fields: [{ key: 'why', control: 'text' }] },
    ],
  }
  expect(formState(plain, 'ask', {}).fields[0]?.editable).toBe(true)
  expect(formState(plain, 'check', {}).fields[0]?.editable).toBe(false)
})

test('a condition that the interface cannot read changes nothing', () => {
  expect(evaluate({ ts: 'data.total > 5' }, {})).toBeUndefined()
  expect(evaluate({ or: [{ ts: 'x' }, { '==': [{ var: 'a' }, 1] }] }, { a: 1 })).toBe(true)
  expect(evaluate({ and: [{ ts: 'x' }, { '==': [{ var: 'a' }, 1] }] }, { a: 1 })).toBeUndefined()
  expect(evaluate({ '!': [{ in: [{ var: 'a' }, ['x', 'y']] }] }, { a: 'z' })).toBe(true)
  expect(evaluate({ '>': [{ var: 'missing' }, 10] }, {})).toBe(false)
})

const field = (control: FormField['control'], more: Partial<FormField> = {}): FormField => ({
  key: 'f',
  control,
  options: [],
  required: true,
  editable: true,
  ...more,
})

test('FM-4 a wrong value says what to enter, and no value says nothing yet', () => {
  expect(checkField(field('email'), 'monica')).toMatch(/^Enter an email address/)
  expect(checkField(field('email'), 'monica@example.edu')).toBeUndefined()
  expect(checkField(field('phone'), 'call me')).toMatch(/^Enter a phone number/)
  expect(checkField(field('select', { options: ['A'] }), 'B')).toMatch(/not one of the options/)
  expect(checkField(field('email'), undefined)).toBeUndefined()
})

test('a review names each missing answer in the words of its control', () => {
  const values = { trip: 'Conference', region: 'Domestic' }
  const found = checkForm(formState(definition, 'request', values), values)
  expect(found.department).toBe('Choose an option.')
  expect(found.departs).toBe('Enter a date.')
  expect(found.airfare).toBe('Enter an amount.')
  expect(found.trip).toBeUndefined()
  expect(found.itinerary).toBeUndefined()
})

test('an empty row and a blank text are no answers; zero and no are', () => {
  expect(answered([{ description: '', quantity: null }], 'repeating')).toBe(false)
  expect(answered('  ')).toBe(false)
  expect(answered(0, 'money')).toBe(true)
  expect(answered(false, 'checkbox')).toBe(false)
})

test('the columns of a repeating section come from its label until a row says more', () => {
  const lines = { key: 'lines', label: 'Line items: description, quantity and unit price' }
  expect(labelledColumns(lines).title).toBe('Line items')
  expect(columnsOf(lines, [])).toEqual([
    { key: 'description', label: 'Description', kind: 'text' },
    { key: 'quantity', label: 'Quantity', kind: 'number' },
    { key: 'unit_price', label: 'Unit price', kind: 'money' },
  ])
  expect(columnsOf(lines, [{ item: 'Belt', cost: 3 }]).map((column) => column.kind)).toEqual([
    'text',
    'money',
  ])
  expect(labelledColumns({ key: 'notes', label: 'Notes: say why it matters' }).columns).toEqual([])
  expect(columnsOf({ key: 'notes', label: 'Notes' }, [])[0]?.key).toBe('text')
})

test('a quantity and a unit price give an amount for each row and a total', () => {
  const lines = { key: 'lines', label: 'Lines: description, quantity and unit price' }
  const rows = rowsOf([
    { description: 'Sensor', quantity: 3, unit_price: 0.1 },
    { description: 'Cable', quantity: 2, unit_price: 19.99 },
    { description: '', quantity: null, unit_price: null },
  ])
  expect(totalsOf(columnsOf(lines, rows), rows)).toEqual({
    column: 'unit_price',
    amounts: [0.3, 39.98, 0],
    total: 40.28,
  })
  expect(filledRows(rows)).toHaveLength(2)
})

test('the total of the rows is said once when an amount of the same part says it', () => {
  const lines = { key: 'lines', label: 'Lines: description, quantity and unit price' }
  const value = [
    { description: 'Workstation', quantity: 24, unit_price: 2340 },
    { description: 'Monitor', quantity: 24, unit_price: 268 },
  ]
  const part = (total: number | null) => [
    { control: 'repeating', value },
    { control: 'money', value: total },
  ]
  expect(totalIsStated(lines, value, part(62_592))).toBe(true)
  // Nobody typed the total yet, or it is another one: the sum of the rows helps.
  expect(totalIsStated(lines, value, part(null))).toBe(false)
  expect(totalIsStated(lines, value, part(62_000))).toBe(false)
  expect(totalIsStated(lines, value, [{ control: 'number', value: 62_592 }])).toBe(false)
  expect(totalIsStated({ key: 'notes', label: 'Notes' }, ['A'], part(0))).toBe(false)
})

test('WF-1 the steps ahead follow the answers', () => {
  const titles = (values: Record<string, never> | object) =>
    routeAhead(definition, values as never).map((step) => step.title)
  expect(titles({ region: 'Domestic', total: 100 })).toEqual(['Manager approval'])
  expect(titles({ region: 'International', total: 9000 })).toEqual([
    'Manager approval',
    'Export control review',
    'Cost review',
  ])
  const open = routeAhead(definition, {})
  expect(open[1]?.condition).toBe('Only when Region is International')
})

test('#317 WF-6 a step with parts is ahead for the parts that the answers ask', () => {
  const parts = [
    { key: 'legal', targets: [{ team: 'legal' }] },
    {
      key: 'it',
      label: 'IT office',
      targets: [{ team: 'it' }],
      skipWhen: { '!=': [{ var: 'region' }, 'International'] },
    },
  ]
  const request = { key: 'request', fields: [{ key: 'region', control: 'text' }] }
  const divided = { steps: [request, { key: 'reviews', parts }] }
  const who = (values: object) => routeAhead(divided, values as never)[0]?.who
  expect(who({ region: 'International' })).toBe('Legal, IT office')
  expect(who({ region: 'Domestic' })).toBe('Legal')
  expect(readByRules(divided, 'request')).toEqual(['region'])
})

test('a submit answers for each field that a rule reads', () => {
  expect(readByRules(definition, 'request').toSorted()).toEqual(['region', 'total'])
})

test('FM-2 a submit answers for a field that a rule of a later step reads', () => {
  // The engine refuses a decision whose rule reads an answer that nobody gave or left empty.
  const steps = [
    { key: 'request', fields: [{ key: 'project', control: 'text' }] },
    {
      key: 'review',
      fields: [{ key: 'risk', control: 'text' }],
      editable: ['risk'],
      rules: [{ when: { '!!': [{ var: 'project' }] }, effect: 'require', targets: ['risk'] }],
    },
  ]
  expect(readByRules({ steps }, 'request')).toEqual(['project'])
  expect(readByRules({ steps }, 'review')).toEqual([])
})

test('#317 a submit says nothing about a field that a later step fills in', () => {
  const steps = [
    { key: 'request', fields: [{ key: 'total', control: 'number' }] },
    {
      key: 'procurement',
      fields: [{ key: 'code', control: 'text' }],
      editable: ['code'],
      skipWhen: { '<=': [{ var: 'total' }, 100] },
    },
    {
      key: 'reviews',
      parts: [{ key: 'it', targets: [], skipWhen: { '!=': [{ var: 'code' }, 'hardware'] } }],
    },
  ]
  expect(readByRules({ steps }, 'request')).toEqual(['total'])
})

test('FM-1 the amounts of a table are in the one currency of the form', () => {
  const definition = {
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        fields: [
          { key: 'items', control: 'repeating' },
          { key: 'total', control: 'money', currency: 'USD' },
        ],
      },
    ],
  }
  const priced = formState(definition, 'request', {}).fields
  expect(priced.map((field) => field.currency)).toEqual(['USD', 'USD'])
})

test('FM-4 a required table with an empty row asks to fill it in, not to add another', () => {
  const field = { key: 'items', control: 'repeating', options: [], required: true, editable: true }
  expect(missingWords(field as unknown as FormField)).toBe('Fill in at least one row.')
})
