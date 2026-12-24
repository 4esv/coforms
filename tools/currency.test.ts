import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import { moneyText } from '../engine/currency.js'
import { parse, serialize } from '../engine/definition.js'
import { classifyChange } from '../engine/edit.js'

// FM-1, DF-1, DF-5, I9, ADR 0033: the currency of a money field.

const file = (field: object) => ({
  schemaVersion: 2,
  steps: [{ key: 'request', targets: [{ starter: 'starter' }], fields: [field] }],
})
const read = (field: object) => parse(JSON.stringify(file(field)))
const MONEY = { key: 'total', control: 'money', label: 'Total', currency: 'EUR' }

test('DF-4 I9 the currency goes through the file, and the schema agrees with the parser', () => {
  expect(serialize(read(MONEY))).toBe(`${JSON.stringify(file(MONEY), null, 2)}\n`)
  const valid = new Ajv2020({ strict: false }).compile(
    JSON.parse(readFileSync(join(import.meta.dirname, '..', 'schemas', 'flow', 'v2.json'), 'utf8'))
  )
  expect(valid(file(MONEY))).toBe(true)
  for (const wrong of [
    { ...MONEY, currency: 'eur' },
    { ...MONEY, control: 'number' },
  ]) {
    expect(() => read(wrong)).toThrow('FM-1')
    expect(valid(file(wrong)), JSON.stringify(wrong)).toBe(false)
  }
  expect(() => read({ ...MONEY, currency: 'XYZ' })).toThrow('ISO 4217')
})

test('DF-5 another currency changes what a number means, so it is structural', () => {
  expect(classifyChange(read(MONEY), read({ ...MONEY, currency: 'USD' }))).toMatchObject([
    { class: 'structural', path: '/steps/request/fields/total/currency' },
  ])
})

test('ADR 0033 an amount has the digits of its currency', () => {
  expect(moneyText(12500, 'USD')).toBe('USD 12,500.00')
  expect(moneyText(1234567.5, 'EUR')).toBe('EUR 1,234,567.50')
  expect(moneyText(980000, 'JPY')).toBe('JPY 980,000')
  expect(moneyText(-3.5, 'KWD')).toBe('KWD -3.500')
  expect(moneyText(12500, undefined)).toBe('12,500')
  expect(moneyText(99.5, undefined)).toBe('99.50')
})
