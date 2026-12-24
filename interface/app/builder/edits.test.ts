import { expect, test } from 'vitest'
import { slugOf } from './create.js'
import {
  addField,
  addStep,
  fieldsInOrder,
  keyFrom,
  moveField,
  moveStep,
  placeField,
  removeField,
  renameField,
  renameStep,
  setListed,
  settleKey,
  stepName,
  stepOf,
} from './edits.js'
import { missingGrants } from './grants.js'
import type { Definition } from './merge.js'
import { applyEdit, optionList, readModel, writeDefinition } from './model.js'

// Issue #294, DF-1, DF-4, FM-1, FM-2, FM-3, AS-7, AC-4: the edits of the
// builder's model. Each one leaves a definition that the engine reads: the
// lists, the rules and the conditions follow a field that is renamed or gone.

const definition: Definition = {
  schemaVersion: 2,
  finalStep: 'chair',
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      sections: [
        {
          key: 'course',
          fields: [
            { key: 'credits', control: 'number' },
            { key: 'why', control: 'text' },
          ],
        },
        { key: 'people', fields: [{ key: 'advisor', control: 'user' }] },
      ],
      visible: ['credits', 'advisor'],
      editable: ['credits', 'why', 'advisor'],
      outcomes: ['submit'],
      rules: [{ when: { '>': [{ var: 'credits' }, 6] }, effect: 'require', targets: ['advisor'] }],
    },
    {
      key: 'chair',
      targets: [{ field: 'advisor' }],
      outcomes: ['approve'],
      completion: { count: 2 },
      skipWhen: { and: [{ '<=': [{ var: 'credits' }, 2] }] },
    },
  ],
}
const edited = (mutate: Parameters<typeof applyEdit>[1]): Definition =>
  applyEdit(definition, mutate)
const steps = (value: Definition): Record<string, unknown>[] =>
  value.steps as Record<string, unknown>[]

test('#294 AS-7 a completion policy round trips and is written only when it is set', () => {
  expect(writeDefinition(readModel(definition))).toEqual(definition)
  const all = edited((model) => {
    for (const step of model.steps) step.completion = step.key === 'chair' ? 'all' : ''
  })
  expect(steps(all).map((step) => step.completion)).toEqual([undefined, 'all'])
  const first = edited((model) => {
    const chair = stepOf(model, 'chair')
    if (chair !== undefined) chair.completion = ''
  })
  expect(steps(first)[1]).not.toHaveProperty('completion')
})

test('#294 AS-7 a step that several people decide has no editable field, and is never the first', () => {
  const flow: Definition = {
    schemaVersion: 2,
    steps: [
      { key: 'request', targets: [], outcomes: ['submit'] },
      { key: 'panel', targets: [], fields: [{ key: 'note', control: 'text' }], editable: ['note'] },
    ],
  }
  const together = applyEdit(flow, (model) => {
    const panel = stepOf(model, 'panel')
    if (panel !== undefined) panel.completion = '2'
  })
  expect(steps(together)[1]).toMatchObject({ completion: { count: 2 } })
  expect(steps(together)[1]).not.toHaveProperty('editable')
  const first = applyEdit(together, (model) => moveStep(model, 'panel', 0))
  expect(steps(first)[0]).toMatchObject({ key: 'panel', editable: ['note'] })
  expect(steps(first)[0]).not.toHaveProperty('completion')
})

test('#294 an edit of one step leaves every other step as it was read', () => {
  const next = edited((model) => {
    const chair = stepOf(model, 'chair')
    if (chair !== undefined) chair.outcomes = 'approve, reject'
  })
  expect(steps(next)[0]).toBe(steps(definition)[0])
  expect(steps(next)[1]?.outcomes).toEqual(['approve', 'reject'])
  expect(edited(() => undefined)).toBe(definition)
})

test('#294 a renamed field keeps its rules, lists, targets and conditions', () => {
  const next = edited((model) => {
    expect(renameField(model, 'request', 'credits', 'Credit hours')).toBe('credit_hours')
    expect(renameField(model, 'request', 'advisor', 'credit_hours')).toBe('credit_hours_2')
  })
  const [request, chair] = steps(next)
  expect(request?.visible).toEqual(['credit_hours', 'credit_hours_2'])
  expect(request?.rules).toEqual([
    { when: { '>': [{ var: 'credit_hours' }, 6] }, effect: 'require', targets: ['credit_hours_2'] },
  ])
  expect(chair?.targets).toEqual([{ field: 'credit_hours_2' }])
  expect(chair?.skipWhen).toEqual({ and: [{ '<=': [{ var: 'credit_hours' }, 2] }] })
  const final = edited((model) => renameStep(model, 'chair', 'Chair review'))
  expect(final.finalStep).toBe('chair_review')
  expect(steps(final)[1]?.key).toBe('chair_review')
})

test('#294 a removed field leaves the lists, and a rule about nothing goes too', () => {
  const next = edited((model) => {
    const request = stepOf(model, 'request')
    if (request !== undefined) removeField(request, 'advisor')
  })
  expect(steps(next)[0]?.visible).toEqual(['credits'])
  expect(steps(next)[0]).not.toHaveProperty('rules')
})

test('#294 a new field can be filled in, and takes its key from its label', () => {
  let key = ''
  const next = edited((model) => {
    key = addField(model, 'request', 'select', 'ab12cd', 'credits')
    const field = stepOf(model, 'request')?.fields.find((entry) => entry.key === key)
    if (field !== undefined) field.label = 'Which term?'
    key = settleKey(model, 'request', key)
  })
  expect(key).toBe('which_term')
  expect(steps(next)[0]?.editable).toContain('which_term')
  expect(steps(next)[0]?.visible).toContain('which_term')
  const [course] = (steps(next)[0]?.sections ?? []) as { fields: Definition[] }[]
  expect(course?.fields.map((field) => field.key)).toEqual(['credits', 'which_term', 'why'])
  expect(course?.fields[1]?.options).toEqual(['Option 1', 'Option 2'])
  expect(keyFrom('Prénom / Name', [])).toBe('prenom_name')
})

test('#294 fields move by one place, across sections, and by a drop', () => {
  const model = readModel(definition)
  const request = stepOf(model, 'request')
  if (request === undefined) throw new Error('no request step')
  const order = (): string[] =>
    fieldsInOrder(request).map((field) => `${field.section}/${field.key}`)
  moveField(request, 'credits', 1)
  expect(order()).toEqual(['course/why', 'course/credits', 'people/advisor'])
  moveField(request, 'credits', 1)
  expect(order()).toEqual(['course/why', 'people/credits', 'people/advisor'])
  moveField(request, 'credits', 1)
  expect(order()).toEqual(['course/why', 'people/advisor', 'people/credits'])
  moveField(request, 'credits', 1)
  expect(order()).toEqual(['course/why', 'people/advisor', 'people/credits'])
  moveField(request, 'advisor', -1)
  expect(order()).toEqual(['course/why', 'course/advisor', 'people/credits'])
  placeField(request, 'credits', 'course', 'why')
  expect(order()).toEqual(['course/credits', 'course/why', 'course/advisor'])
})

test('#294 steps are added between others, moved and named', () => {
  const model = readModel(definition)
  const key = addStep(model, 1)
  expect(model.steps.map((step) => step.key)).toEqual(['request', key, 'chair'])
  expect(stepName({ key })).toBe('Step 3')
  expect(stepName({ key: 'chair_review' })).toBe('Chair review')
  moveStep(model, key, 2)
  expect(model.steps.map((step) => step.key)).toEqual(['request', 'chair', key])
})

test('#294 I9 an option may hold a comma, and the last visible field stays visible', () => {
  const field = { key: 'a', control: 'select', options: ['Yes, please', 'No'] }
  const flow = { schemaVersion: 2, steps: [{ key: 's', targets: [], fields: [field] }] }
  const read = readModel(flow).steps[0]?.fields[0]
  expect(read === undefined ? [] : optionList(read)).toEqual(['Yes, please', 'No'])
  const [step] = readModel(definition).steps
  if (step === undefined) throw new Error('no step')
  expect(setListed(step, step.visible, 'credits', false)).toBe('advisor')
  expect(setListed(step, 'credits', 'credits', false)).toBe('credits')
})

test('#294 AC-4 publishing offers only the permissions that nobody gave yet', () => {
  const model = readModel({
    schemaVersion: 2,
    steps: [
      { key: 'request', targets: [{ starter: 'starter' }], outcomes: ['submit'] },
      {
        key: 'chair',
        targets: [{ user: 'lee' }, { field: 'advisor' }],
        outcomes: ['approve', 'reject'],
      },
    ],
  })
  const held = [
    { principal: 'sam', scopes: ['step.outcome:submit'], resource: 'flow:x' },
    { principal: 'lee', scopes: ['step.outcome:approve'], resource: 'flow:x/step:chair' },
  ]
  expect(missingGrants(model, held, 'x', ['sam'], 'dana')).toEqual([
    { step: 'chair', target: 'lee', principal: 'lee', outcome: 'reject' },
  ])
})

test('#294 the address of a form comes from its title', () => {
  expect(slugOf('Course overload (EU)')).toBe('course-overload-eu')
  expect(slugOf('Course overload', ['course-overload'])).toBe('course-overload-2')
})

test('FM-8 a signature keeps its statement, and another control loses it', () => {
  const field = { key: 'a', control: 'signature', label: 'Approval', statement: 'I approve this' }
  const file = {
    schemaVersion: 2,
    steps: [
      {
        key: 's',
        targets: [{ starter: 'starter' }],
        fields: [field],
        editable: ['a'],
        outcomes: ['submit'],
      },
    ],
  }
  const model = readModel(file)
  expect(writeDefinition(model)).toEqual(file)
  const [held] = model.steps[0]?.fields ?? []
  if (held === undefined) throw new Error('no field')
  held.control = 'text'
  expect(JSON.stringify(writeDefinition(model))).not.toContain('statement')
})
