import { expect, test } from 'vitest'
import { valuesOf } from './set.js'

// FM-8, FM-1, DX-3: `coforms task complete --set approval="signed:Name"`.

const fields = [
  { key: 'approval', control: 'signature' },
  { key: 'total', control: 'money' },
  { key: 'urgent', control: 'checkbox' },
  { key: 'topics', control: 'multi-select' },
  { key: 'note', control: 'long-text' },
  { key: 'lines', control: 'repeating' },
]

test('FM-8 DX-3 --set reads a value by the control of its field', () => {
  expect(
    valuesOf(
      ['approval=signed:Ingrid Soto', 'total=12.50', 'urgent=true', 'topics=a, b', 'note=a=b'],
      fields
    )
  ).toEqual({
    approval: { typed: 'Ingrid Soto' },
    total: 12.5,
    urgent: true,
    topics: ['a', 'b'],
    note: 'a=b',
  })
})

test('FM-8 DX-3 --set names what it cannot read', () => {
  expect(() => valuesOf(['approval=Ingrid Soto'], fields)).toThrow(/signed:Your name/)
  expect(() => valuesOf(['total=twelve'], fields)).toThrow(/must be a number/)
  expect(() => valuesOf(['urgent=yes'], fields)).toThrow(/true or false/)
  expect(() => valuesOf(['lines=x'], fields)).toThrow(/--data/)
  expect(() => valuesOf(['other=x'], fields)).toThrow(/its fields are approval, total/)
  expect(() => valuesOf(['note'], fields)).toThrow(/<field>=<value>/)
})
