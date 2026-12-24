import { expect, test } from 'vitest'
import { renameField } from './edits.js'
import {
  callsOf,
  firstParams,
  outcomeInCalls,
  setOptionsFrom,
  sourceOf,
  textExpression,
} from './mapping.js'
import { readModel, writeDefinition } from './model.js'

// SE-7, FM-6, ADR 0023: what a step sends is edited in words and written as
// JSON Logic, and what the builder cannot draw stays as it is (DF-4).

const flow = () =>
  readModel({
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [
          { key: 'total', control: 'money' },
          { key: 'major', control: 'select', options: ['Other'], optionsFrom: 'sis.majors' },
        ],
      },
      {
        key: 'approval',
        targets: [{ starter: 'starter' }],
        outcomes: ['approve', 'reject'],
        calls: [
          {
            operation: 'chat.message',
            params: { text: { cat: ['Total ', { var: 'total' }] } },
            outcomes: ['approve'],
          },
        ],
      },
    ],
  })

test('SE-7 a text with names in it goes to an expression and back', () => {
  const keys = new Set(['total', 'form'])
  const text = 'No. {{number}}: {{ total }} for {{form}} at {{context.form}}, {{half'
  const expression = textExpression(text, keys)
  expect(expression).toEqual({
    cat: [
      'No. ',
      { var: 'context.number' },
      ': ',
      { var: 'total' },
      ' for ',
      { var: 'form' },
      ' at ',
      { var: 'context.form' },
      ', {{half',
    ],
  })
  expect(sourceOf(expression, keys)).toEqual({
    kind: 'text',
    text: text.replace('{{ total }}', '{{total}}'),
  })
  expect(textExpression('Plain words', keys)).toBe('Plain words')
  const other = { '*': [{ var: 'total' }, 2] }
  expect(sourceOf(other, keys)).toEqual({ kind: 'other', json: JSON.stringify(other) })
})

test('SE-7 a new call starts with what the receiver needs', () => {
  expect(Object.keys(firstParams(flow(), []))).toEqual([
    'number',
    'form',
    'step',
    'outcome',
    'link',
  ])
  expect(firstParams(flow(), ['total', 'student', 'user'])).toEqual({
    total: { var: 'total' },
    user: { var: 'context.user' },
  })
  expect(firstParams(flow(), ['text']).text).toHaveProperty('cat')
})

test('SE-7 DF-4 a renamed answer and a removed button reach the calls', () => {
  const model = flow()
  expect(writeDefinition(model)).toEqual(writeDefinition(flow()))
  renameField(model, 'request', 'total', 'sum')
  const [, approval] = model.steps
  if (approval === undefined) throw new Error('no step')
  expect(callsOf(approval)[0]?.params).toEqual({ text: { cat: ['Total ', { var: 'sum' }] } })
  outcomeInCalls(approval, 'approve', 'agree')
  expect(callsOf(approval)[0]?.outcomes).toEqual(['agree'])
  outcomeInCalls(approval, 'agree')
  expect(approval.raw).not.toHaveProperty('calls')
})

test('FM-6 a choice field takes its options from a read and back from its list', () => {
  const model = flow()
  const field = model.steps[0]?.fields[1]
  if (field === undefined) throw new Error('no field')
  setOptionsFrom(field, 'sis.programs')
  expect(JSON.stringify(writeDefinition(model))).toContain('"optionsFrom":"sis.programs"')
  setOptionsFrom(field, '')
  expect(JSON.stringify(writeDefinition(model))).not.toContain('optionsFrom')
})
