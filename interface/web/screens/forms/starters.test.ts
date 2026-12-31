import { expect, test } from 'vitest'
import {
  addressProblem,
  definitionOf,
  fileOf,
  readFlowFile,
  STARTERS,
  type StarterOptions,
  slugOf,
  stepsOf,
} from './starters.js'

const options: StarterOptions = { me: 'ana', second: 5000, third: 50_000, team: '' }
const who = (target: object): string => JSON.stringify(target)

test('DF-1 multi-level approval says above which amount each level approves', () => {
  const steps = stepsOf(definitionOf('levels', options), who)
  expect(steps.map((step) => [step.title, step.condition])).toEqual([
    ['Request', undefined],
    ['Manager approval', undefined],
    ['Finance approval', 'Only when Amount is over 5,000.00'],
    ['Executive approval', 'Only when Amount is over 50,000.00'],
  ])
})

test('DF-1 a committee decides together, and the chosen team is the committee', () => {
  const last = stepsOf(definitionOf('committee', { ...options, team: 'board' }), who).at(-1)
  expect(last?.who).toBe('{"team":"board"}. Everybody must approve.')
})

test('DF-1 every later step shows the answers of the request and asks for none again', () => {
  for (const { key } of STARTERS) {
    const [first, ...later] = definitionOf(key, options).steps as {
      sections: { fields: { key: string; required?: boolean }[] }[]
      editable?: string[]
    }[]
    for (const step of later) {
      const keys = step.sections.flatMap((section) => section.fields)
      for (const held of first?.sections.flatMap((section) => section.fields) ?? []) {
        expect(keys.find((one) => one.key === held.key)?.required).toBeUndefined()
        expect(step.editable ?? []).not.toContain(held.key)
      }
    }
  }
})

test('DF-4 a form that was exported comes back as it was', () => {
  const definition = definitionOf('levels', options)
  const text = fileOf(definition)
  expect(text.startsWith('{\n  "schemaVersion": 2,')).toBe(true)
  expect(readFlowFile('travel-request.flow.json', text)).toEqual({
    slug: 'travel-request',
    title: 'Travel request',
    definition,
  })
})

test('DF-4 a file that is no form says why', () => {
  expect(readFlowFile('a.json', 'hello')).toEqual({
    error: 'a.json is not a form file. It does not hold JSON.',
  })
  expect(readFlowFile('a.json', '{"steps":[]}')).toEqual({
    error: 'a.json is not a form file. It names no steps.',
  })
})

test('DF-1 a copy gets an address that is free', () => {
  expect(slugOf('Purchase requisition (copy)')).toBe('purchase-requisition-copy')
  expect(slugOf('Réunion', ['reunion', 'reunion-2'])).toBe('reunion-3')
})

test('an address that a title cannot give is asked for, in words', () => {
  expect(addressProblem('leave-request', [], true)).toBeUndefined()
  expect(addressProblem('', [], false), 'nobody pressed Create form yet').toBeUndefined()
  expect(slugOf('休暇申請')).toBe('')
  expect(addressProblem('', [], true)).toBe(
    'Write an address in letters from a to z or in numbers.'
  )
  expect(addressProblem('travel', ['travel'], false)).toBe('An existing form uses this address.')
})
