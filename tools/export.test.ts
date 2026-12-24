import { expect, test } from 'vitest'
import type { FlowDefinition } from '../engine/definition.js'
import { csvLine, exportedValues, valueCell } from '../engine/export.js'

// VT-9, FM-3, I8: a CSV file that a spreadsheet opens without running anything,
// with the values that the reader may see and no other.

test('VT-9 a cell is quoted when it must be, and an empty one is empty', () => {
  expect(csvLine(['a', undefined, null, 3, true, 'x,y', 'he said "no"', 'two\nlines'])).toBe(
    'a,,,3,true,"x,y","he said ""no""","two\nlines"\r\n'
  )
})

test('VT-9 text that starts a formula gets an apostrophe, and a number does not', () => {
  for (const text of ['=1+1', '+44 20', '-2', '@SUM(A1)', '\t=1', '  =1', '＝1', '\r=1']) {
    const [cell] = csvLine([text]).split('\r\n')
    expect(cell?.replace(/^"/, '').startsWith("'"), JSON.stringify(text)).toBe(true)
  }
  expect(csvLine([-2])).toBe('-2\r\n')
  expect(csvLine(['=HYPERLINK("http://x","y")'])).toBe('"\'=HYPERLINK(""http://x"",""y"")"\r\n')
  expect(csvLine(['a=1', '2026-01-01'])).toBe('a=1,2026-01-01\r\n')
})

test('VT-9 a formula inside a text does not run where a semicolon splits the file', () => {
  const starts = /^["\s]*[=+\-@＝＋－＠].*[(|!]/
  for (const text of [
    'a;=HYPERLINK("http://x")',
    "a; \"=1+cmd|' /C calc'!A0",
    'a\n@SUM(A1)',
    'a\t＝1+cmd|x',
    'a\r\n =WEBSERVICE("http://x")',
  ]) {
    const cells = csvLine(['x', text]).split(/[;\t\r\n]/)
    expect(cells.filter((cell) => starts.test(cell))).toEqual([])
  }
  const list = 'Bring:\n- two chairs\n- a lamp; 3 = many'
  expect(csvLine([list])).toBe(`"${list}"\r\n`)
  const begun = performance.now()
  csvLine(['\n'.repeat(200_000), '\t='.repeat(100_000), `;${' '.repeat(200_000)}`])
  expect(performance.now() - begun).toBeLessThan(1000)
})

test('VT-9 a list is one cell, and a repeating field has a line for each row', () => {
  expect(valueCell(['Families', 'Adults'])).toBe('Families; Adults')
  expect(
    valueCell([
      { item: 'Paint', quantity: 2 },
      { item: 'Brush', quantity: 1 },
    ])
  ).toBe('item: Paint; quantity: 2\nitem: Brush; quantity: 1')
  expect(valueCell({ name: 'Ana', at: 5, tags: ['a', 'b'] })).toBe('name: Ana; at: 5; tags: a, b')
  expect(valueCell(null)).toBeNull()
  expect(valueCell(false)).toBe(false)
})

const definition: FlowDefinition = {
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: [
        { key: 'why', control: 'text' },
        { key: 'cost', control: 'money' },
      ],
      visible: ['why', 'cost'],
      rules: [{ when: { '==': [{ var: 'why' }, 'free'] }, effect: 'hide', targets: ['cost'] }],
    },
    {
      key: 'finance',
      targets: [{ user: 'bea' }],
      fields: [
        { key: 'why', control: 'text' },
        { key: 'code', control: 'text' },
        { key: 'secret', control: 'text' },
      ],
      visible: ['why', 'code'],
    },
  ],
}
const values = { why: 'train', cost: 40, code: 'T1', secret: 'x', stray: 'y' }

test('VT-9 FM-3 I8 the values are those that the reached steps show', () => {
  const read = (steps: readonly string[], over = {}) =>
    exportedValues(
      'sam',
      { definitionVersion: '', assignees: [], connectorCalls: [], values: { ...values, ...over } },
      {
        flow: 'trip',
        definition,
        log: [],
        grants: [{ principal: 'sam', scopes: ['instance.read'], resource: 'flow:trip' }],
      },
      new Set(steps)
    )
  expect(read(['request'])).toEqual({ why: 'train', cost: 40 })
  expect(read(['request', 'finance'])).toEqual({ why: 'train', cost: 40, code: 'T1' })
  expect(read(['request'], { why: 'free' }), 'a rule hides the cost').toEqual({ why: 'free' })
  expect(read([]), 'the request form is always reached').toEqual(read(['request']))
})
