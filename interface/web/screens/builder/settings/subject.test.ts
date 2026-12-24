import { expect, test } from 'vitest'
import { readModel } from '../../../../app/builder/model.js'
import { exampleSubject, insertField, subjectProblem, withKeys, withLabels } from './subject.js'

const fields =
  readModel({
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        fields: [
          { key: 'city', control: 'text', label: 'Destination' },
          { key: 'cost', control: 'money', label: 'Cost' },
        ],
      },
    ],
  }).steps[0]?.fields ?? []

test('VT-7 a person reads labels and the definition keeps keys', () => {
  expect(withLabels('Travel to {city}, {gone}', fields)).toBe('Travel to {Destination}, {gone}')
  expect(withKeys('Travel to {Destination} for {cost}', fields)).toBe('Travel to {city} for {cost}')
})

test('VT-7 a subject that the server would refuse says why', () => {
  expect(subjectProblem('Travel to {Destination}', fields)).toBeUndefined()
  expect(subjectProblem('Travel to {Town}', fields)).toBe('No field is called “Town”.')
  expect(subjectProblem('Travel to {Destination', fields)).toBe('A brace has no pair.')
  expect(subjectProblem('Travel {}', fields)).toBe('Name a field between the braces.')
})

test('VT-7 the example has made-up answers', () => {
  expect(exampleSubject('Travel to {city}, {cost}', 'Travel', fields)).toBe(
    'Travel to Example answer, 1,250.00'
  )
  expect(exampleSubject('Travel to {city}', 'Travel', fields, { city: 'Leeds' })).toBe(
    'Travel to Leeds'
  )
  expect(exampleSubject('', 'Travel', fields)).toBe('Travel: Example answer')
})

test('VT-7 a picked field goes to the caret', () => {
  expect(insertField('Travel to', 9, 'Cost')).toEqual({ text: 'Travel to {Cost}', caret: 16 })
  expect(insertField('', 0, 'Cost')).toEqual({ text: '{Cost}', caret: 6 })
})
