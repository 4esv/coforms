import { expect, test } from 'vitest'
import { moveStep, removeField, renameField, stepOf } from './edits.js'
import { grantsOfStep } from './grants.js'
import { type BuilderStep, NOTHING, readModel, writeDefinition } from './model.js'
import {
  addPart,
  divideStep,
  movePart,
  nameOfPart,
  partOf,
  removePart,
  renamePart,
  uniteStep,
} from './parts.js'

// Issue #317, WF-6, DF-4: the builder's edits of a step with parts. The engine
// reads what each of them writes in tools/step-parts.test.ts.

const over = { '>': [{ var: 'amount' }, 5000] }
const definition = {
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: [
        { key: 'amount', control: 'number', required: true },
        { key: 'buyer', control: 'user' },
      ],
      editable: ['amount', 'buyer'],
      outcomes: ['submit'],
    },
    {
      key: 'review',
      fields: [
        { key: 'amount', control: 'number' },
        { key: 'buyer', control: 'user' },
      ],
      outcomes: ['approve'],
      deadlineMinutes: 2880,
      parts: [
        { key: 'legal', label: 'Legal office', targets: [{ team: 'legal' }], fields: ['buyer'] },
        {
          key: 'finance',
          targets: [{ user: 'kim' }, { field: 'buyer' }],
          completion: { count: 2 },
          skipWhen: { '!': [over] },
          deadlineMinutes: 1440,
          escalationTargets: [{ team: 'board' }],
        },
        { key: 'blind', targets: [{ user: 'jo' }], fields: [], completion: 'all' },
      ],
    },
    { key: 'order', targets: [{ user: 'kim' }], outcomes: ['file'], takeover: 'always' },
  ],
}

function open(key = 'review') {
  const model = readModel(structuredClone(definition))
  const step = stepOf(model, key)
  if (step === undefined) throw new Error('no step')
  const written = (): Record<string, unknown> => {
    const out = writeDefinition(model)
    return (out.steps as Record<string, unknown>[]).find((one) => one.key === key) ?? {}
  }
  return { model, step, written }
}
const keys = (step: BuilderStep) => step.parts.map((part) => part.key)

test('#317 DF-4 a definition with parts comes back as it was read', () => {
  expect(writeDefinition(readModel(structuredClone(definition)))).toEqual(definition)
})

test('#317 WF-6 a plain step becomes parts, and its people keep it', () => {
  const { step, written } = open('order')
  divideStep(step)
  expect(step.parts.map(nameOfPart)).toEqual(['Part 1', 'Part 2'])
  expect(step.takeover).toBe('')
  step.parts[1]?.targets.push('team:legal')
  expect(written()).toEqual({
    key: 'order',
    outcomes: ['file'],
    parts: [
      { key: 'part_1', label: 'Part 1', targets: [{ user: 'kim' }] },
      { key: 'part_2', label: 'Part 2', targets: [{ team: 'legal' }] },
    ],
  })
})

test('#317 WF-6 parts become one group that needs as many approvals', () => {
  const { step, written } = open()
  const blind = partOf(step, 'blind')
  if (blind !== undefined) blind.completion = ''
  uniteStep(step)
  expect(written()).toMatchObject({
    targets: [{ team: 'legal' }, { user: 'kim' }, { field: 'buyer' }, { user: 'jo' }],
    completion: { count: 4 },
    escalationTargets: [{ team: 'board' }],
  })
  expect(written()).not.toHaveProperty('parts')
})

test('#317 WF-6 parts are added, ordered, named and removed', () => {
  const { step, written } = open()
  expect(addPart(step)).toBe('part_4')
  expect(renamePart(step, 'part_4', 'Safety office'), 'a new part takes its key').toBe(
    'safety_office'
  )
  expect(renamePart(step, 'legal', 'Lawyers'), 'a part that was saved keeps its key').toBe('legal')
  movePart(step, 'safety_office', -1)
  movePart(step, 'legal', -1)
  expect(keys(step)).toEqual(['legal', 'finance', 'safety_office', 'blind'])
  removePart(step, 'safety_office')
  removePart(step, 'blind')
  removePart(step, 'legal')
  // One part is no parts: what it set belongs to the step.
  expect(written()).toMatchObject({
    targets: [{ user: 'kim' }, { field: 'buyer' }],
    completion: { count: 2 },
    skipWhen: { '!': [over] },
    deadlineMinutes: 1440,
    escalationTargets: [{ team: 'board' }],
  })
})

test('#317 FM-3 a field that is renamed or removed is so in the parts too', () => {
  const { model, step, written } = open()
  renameField(model, 'request', 'amount', 'total')
  expect(partOf(step, 'finance')?.skipWhen).toEqual({
    kind: 'not',
    item: { kind: 'compare', op: '>', left: 'total', right: 5000 },
  })
  renameField(model, 'request', 'buyer', 'contact')
  expect(partOf(step, 'finance')?.targets).toEqual(['kim', 'field:contact'])
  removeField(step, 'buyer')
  expect(partOf(step, 'legal')?.fields, 'no field is not every field').toBe(NOTHING)
  expect((written().parts as object[])[0]).toMatchObject({ fields: [] })
})

test('#317 AC-4 the people of every part need the outcomes of the step', () => {
  const { step } = open()
  expect(grantsOfStep(step, [], 'me').map((grant) => grant.target)).toEqual([
    'team:legal',
    'kim',
    'jo',
  ])
})

test('#317 WF-6 the request form never has parts', () => {
  const { model } = open()
  moveStep(model, 'review', 0)
  expect(model.steps[0]?.parts).toEqual([])
  expect(model.steps[0]?.targets).toContain('team:legal')
})
