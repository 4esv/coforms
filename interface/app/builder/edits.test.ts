import { expect, test } from 'vitest'
import { slugOf } from './create.js'
import {
  addField,
  addStep,
  copyFields,
  copyStep,
  fieldsInOrder,
  keyFrom,
  labelOutcome,
  moveField,
  moveStep,
  outcomeLabel,
  outcomeWords,
  pasteFields,
  placeField,
  readCopied,
  removeField,
  removeOutcome,
  renameField,
  renameOutcome,
  renameStep,
  setListed,
  settleKey,
  stepName,
  stepOf,
  unsureReads,
} from './edits.js'
import { missingGrants } from './grants.js'
import type { Definition } from './merge.js'
import { applyEdit, fieldsForEmail, optionList, readModel, writeDefinition } from './model.js'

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

test('#294 DF-1 a copied step has fields of its own, and its rules read them', () => {
  const model = readModel(definition)
  const [first] = model.steps
  if (first === undefined) throw new Error('no step')
  first.rules = [
    {
      when: { kind: 'compare', op: '>', left: 'credits', right: 6 },
      effect: 'require',
      targets: 'why',
    },
  ]
  const later = JSON.stringify(model.steps.slice(1))
  const key = copyStep(model, 'request')
  expect(key).toBe('request_2')
  const copy = stepOf(model, key)
  expect(copy?.fields.map((field) => field.key)).toEqual(['credits_2', 'why_2', 'advisor_2'])
  expect(copy?.rules).toEqual([
    {
      when: { kind: 'compare', op: '>', left: 'credits_2', right: 6 },
      effect: 'require',
      targets: 'why_2',
    },
  ])
  expect(JSON.stringify(model.steps.slice(2)), 'the other steps read the first form').toBe(later)
})

test('#294 DF-1 FM-1 a field travels to another step and keeps what the builder does not edit', () => {
  const model = readModel({
    schemaVersion: 2,
    steps: [
      { key: 'one', fields: [{ key: 'cost', control: 'money', label: 'Cost', default: 5 }] },
      { key: 'two', fields: [{ key: 'note', control: 'text' }], editable: ['note'] },
    ],
  })
  const [one] = model.steps
  if (one === undefined) throw new Error('no step')
  const text = copyFields(one, ['cost'])
  expect(pasteFields(model, 'two', readCopied(text), 'note')).toEqual(['cost_2'])
  const steps = writeDefinition(model).steps as Record<string, unknown>[]
  expect(steps[1]).toMatchObject({
    fields: [{ key: 'note' }, { key: 'cost_2', control: 'money', label: 'Cost', default: 5 }],
    editable: ['note', 'cost_2'],
  })
  expect(readCopied('a shopping list')).toEqual([])
  expect(readCopied('{"fields":[]}')).toEqual([])
})

test('#294 WF-2 an outcome keeps its destination through a new name, and says where it leads', () => {
  const model = readModel({
    schemaVersion: 2,
    steps: [
      { key: 'request', outcomes: ['submit'] },
      {
        key: 'review',
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: { reject: { end: 'rejected' }, approve: { to: 'chair' } },
      },
      { key: 'finance', outcomes: ['approve'] },
      { key: 'chair', outcomes: ['approve'] },
    ],
  })
  const review = stepOf(model, 'review')
  const chair = stepOf(model, 'chair')
  if (review === undefined || chair === undefined) throw new Error('no step')
  expect(outcomeWords(model, review, 'approve')).toBe('Goes to Chair')
  expect(outcomeWords(model, review, 'reject')).toBe('Ends here: Rejected')
  expect(outcomeWords(model, chair, 'approve')).toBe('Finishes it')
  renameOutcome(review, 'reject', 'Turn down')
  renameStep(model, 'chair', 'director')
  removeOutcome(review, 'send_back')
  expect((writeDefinition(model).steps as Record<string, unknown>[])[1]).toMatchObject({
    outcomes: ['approve', 'turn_down'],
    transitions: { turn_down: { end: 'rejected' }, approve: { to: 'director' } },
  })
})

test('#294 WF-1 a skip condition names the fields a person may leave empty', () => {
  const model = readModel(definition)
  const field = model.steps[0]?.fields.find((entry) => entry.key === 'credits')
  const reads = (): readonly string[] =>
    unsureReads(model, {
      kind: 'not',
      item: { kind: 'compare', op: '<=', left: 'credits', right: 2 },
    }).map((entry) => entry.key)
  expect(reads()).toEqual(['credits'])
  if (field !== undefined) field.required = true
  expect(reads()).toEqual([])
})

test('FM-3 DF-4 an edit of a step that only reads lets nobody change its answers', () => {
  const definition = {
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [{ key: 'note', control: 'text' }],
        editable: ['note'],
      },
      {
        key: 'manager',
        targets: [{ 'manager-of': 'starter' }],
        fields: [{ key: 'note', control: 'text' }],
        outcomes: ['approve'],
      },
    ],
  }
  const later = applyEdit(definition, (model) => {
    const step = model.steps[1]
    if (step !== undefined) step.deadlineMinutes = '60'
  })
  expect(steps(later)[1]).toMatchObject({ deadlineMinutes: 60 })
  expect(steps(later)[1]).not.toHaveProperty('editable')
  const added = applyEdit(later, (model) => {
    addField(model, 'manager', 'text', 'abc123')
  })
  expect(steps(added)[1]).toMatchObject({ editable: ['field_abc123'] })
  const removed = applyEdit(added, (model) => {
    const step = model.steps[1]
    if (step !== undefined) removeField(step, 'field_abc123')
  })
  expect(steps(removed)[1]).not.toHaveProperty('editable')
})

test('ADR 0032 a label is what people read, and the key stays', () => {
  const model = readModel({
    schemaVersion: 2,
    steps: [
      {
        key: 'review',
        label: 'Budget review',
        targets: [{ starter: 'starter' }],
        sections: [{ key: 'facts', label: 'The facts', fields: [] }],
        outcomes: ['approve', 'send_back'],
        outcomeLabels: { send_back: 'Return for changes' },
      },
      { key: 'step2', targets: [{ starter: 'starter' }], outcomes: ['submit'] },
    ],
  })
  const [review] = model.steps
  if (review === undefined) throw new Error('no step')
  expect(stepName(review)).toBe('Budget review')
  expect(renameStep(model, 'review', 'CFO review')).toBe('review')
  expect(renameStep(model, 'step2', 'HR check')).toBe('hr_check')
  renameOutcome(review, 'send_back', 'Send it back')
  labelOutcome(review, 'approve', 'Agree')
  expect(outcomeLabel(review, 'approve')).toBe('Agree')
  const written = writeDefinition(model).steps as Record<string, unknown>[]
  expect(written[0]).toMatchObject({
    key: 'review',
    label: 'CFO review',
    sections: [{ key: 'facts', label: 'The facts' }],
    outcomeLabels: { approve: 'Agree', send_back: 'Send it back' },
  })
  expect(written[1]).toMatchObject({ key: 'hr_check', label: 'HR check' })
  removeOutcome(review, 'send_back')
  expect((writeDefinition(model).steps as Record<string, unknown>[])[0]).toMatchObject({
    outcomeLabels: { approve: 'Agree' },
  })
})

test('SE-2 the answers in an email follow a renamed field, and a removed one leaves them', () => {
  const model = readModel({
    schemaVersion: 2,
    emailFields: ['total', 'department'],
    steps: [
      {
        key: 'request',
        targets: [],
        sections: [
          {
            key: 'main',
            fields: [
              { key: 'total', control: 'money', label: 'Total' },
              { key: 'department', control: 'text', label: 'Department' },
              { key: 'quote', control: 'file', label: 'Quote' },
            ],
          },
        ],
      },
    ],
  })
  expect(fieldsForEmail(model).map((field) => field.key)).toEqual(['total', 'department'])
  renameField(model, 'request', 'total', 'Amount')
  expect(writeDefinition(model).emailFields).toEqual(['Amount', 'department'])
  const step = stepOf(model, 'request')
  if (step === undefined) throw new Error('no step')
  removeField(step, 'Amount')
  expect(writeDefinition(model).emailFields).toEqual(['department'])
  removeField(step, 'department')
  expect(writeDefinition(model)).not.toHaveProperty('emailFields')
})
