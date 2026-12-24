import { expect, test } from 'vitest'
import { fieldOf, stepOf } from '../../../../app/builder/edits.js'
import { applyEdit, type BuilderModel, readModel } from '../../../../app/builder/model.js'
import { changeWords, placeName, placeOfPath } from './places.js'
import { problemsOf } from './problems.js'
import {
  addSection,
  placeFields,
  placeSection,
  removeSection,
  renameSection,
  sectionName,
  toggleRequired,
} from './sections.js'
import {
  accessOf,
  dropField,
  editField,
  renameEverywhere,
  setAccess,
  setRaw,
  showEarlier,
  usesOf,
} from './shared.js'

const FORM = {
  schemaVersion: 2,
  title: 'Travel to {city}',
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      sections: [
        {
          key: 'trip',
          fields: [
            { key: 'city', control: 'text', label: 'City', required: true },
            { key: 'cost', control: 'money', label: 'Cost', default: 100 },
          ],
        },
      ],
      editable: ['city', 'cost'],
    },
    {
      key: 'manager',
      targets: [{ 'manager-of': 'starter' }],
      fields: [{ key: 'note', control: 'text', label: 'Note' }],
      editable: ['note'],
      outcomes: ['approve', 'reject'],
      skipWhen: { '<': [{ var: 'cost' }, 50] },
    },
  ],
} as Record<string, unknown>

const step = (definition: Record<string, unknown>, key: string) => {
  const found = stepOf(readModel(definition), key)
  if (found === undefined) throw new Error(key)
  return found
}
const edit = (change: (model: BuilderModel) => void, form = FORM) => applyEdit(form, change)

test('FM-3 a later step shows an earlier answer as a copy that nobody may change', () => {
  const shown = edit((model) => showEarlier(model, 'manager'))
  const manager = step(shown, 'manager')
  expect(manager.fields.map((field) => field.key)).toEqual(['city', 'cost', 'note'])
  expect(manager.sections.map((section) => section.key)).toEqual(['trip', 'manager'])
  expect(fieldOf(manager, 'city')).toMatchObject({ required: false, label: 'City' })
  expect(fieldOf(manager, 'cost')?.raw).not.toHaveProperty('default')
  expect(accessOf(manager, 'city')).toBe('read')
  expect(accessOf(manager, 'note')).toBe('edit')
  const open = edit((model) => setAccess(model, 'manager', 'cost', 'edit'), shown)
  expect(accessOf(step(open, 'manager'), 'cost')).toBe('edit')
  const gone = edit((model) => {
    setAccess(model, 'manager', 'cost', 'hidden')
    setAccess(model, 'manager', 'city', 'hidden')
  }, open)
  expect(step(gone, 'manager').sections.map((section) => section.key)).toEqual(['manager'])
  expect(accessOf(step(gone, 'manager'), 'note')).toBe('edit')
})

test('FM-3 a step with fields of its own only as copies lets nobody change them', () => {
  const bare = edit((model) => dropField(model, 'manager', 'note'))
  const shown = edit((model) => showEarlier(model, 'manager'), bare)
  expect(step(shown, 'manager').editable).toBe('-')
  expect((shown.steps as Record<string, unknown>[])[1]).not.toHaveProperty('editable')
})

test('FM-1 an edit reaches every copy, and a removal of the question removes them', () => {
  const shown = edit((model) => showEarlier(model, 'manager'))
  const next = edit(
    (model) =>
      editField(model, 'city', (field, home) => {
        field.label = 'Destination'
        if (home) setRaw(field, 'default', 'Leeds')
      }),
    shown
  )
  expect(fieldOf(step(next, 'manager'), 'city')?.label).toBe('Destination')
  expect(fieldOf(step(next, 'request'), 'city')?.raw).toMatchObject({ default: 'Leeds' })
  expect(fieldOf(step(next, 'manager'), 'city')?.raw).not.toHaveProperty('default')
  const removed = edit((model) => dropField(model, 'request', 'city'), next)
  expect(fieldOf(step(removed, 'manager'), 'city')).toBeUndefined()
})

test('DF-4 another key goes everywhere the form names it', () => {
  const shown = edit((model) => showEarlier(model, 'manager'))
  const next = edit((model) => {
    renameEverywhere(model, 'city', 'destination')
    renameEverywhere(model, 'cost', 'total')
  }, shown)
  expect(next.title).toBe('Travel to {destination}')
  expect(step(next, 'manager').fields.map((field) => field.key)).toEqual([
    'destination',
    'total',
    'note',
  ])
  expect(step(next, 'manager').skipWhen).toMatchObject({ left: 'total' })
  expect(usesOf(readModel(next), 'total')).toEqual(['Decides whether Manager is skipped'])
  expect(usesOf(readModel(next), 'destination')).toEqual(['Part of the request subject'])
})

test('FM-1 sections: add, rename, order, remove', () => {
  const flat = {
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [{ key: 'a', control: 'text' }],
      },
    ],
  }
  const next = applyEdit(flat, (model) => {
    const [request] = model.steps
    if (request === undefined) return
    const first = addSection(request)
    addSection(request)
    renameSection(request, first, 'About you')
    placeSection(request, 'section_2', 'about_you')
  })
  const [request] = readModel(next).steps
  expect(request?.sections.map((section) => section.key)).toEqual(['section_2', 'about_you'])
  expect(request?.fields[0]?.section).toBe('about_you')
  expect([sectionName({ key: 'section_2' }), sectionName({ key: 'about_you' })]).toEqual([
    'Section 2',
    'About you',
  ])
  const removed = applyEdit(next, (model) => {
    const [held] = model.steps
    if (held !== undefined) removeSection(held, 'about_you', false)
  })
  expect(readModel(removed).steps[0]?.fields[0]?.section).toBe('section_2')
})

test('FM-1 several fields move together and are required together', () => {
  const next = edit((model) => {
    const request = stepOf(model, 'request')
    if (request === undefined) return
    const other = addSection(request, 'trip')
    placeFields(request, ['cost', 'city'], other, undefined)
    toggleRequired(request, ['cost', 'city'])
  })
  const request = step(next, 'request')
  expect(request.fields.map((f) => [f.key, f.section, f.required])).toEqual([
    ['city', 'section_2', true],
    ['cost', 'section_2', true],
  ])
})

test('DF-2 what the form still needs is said in words', () => {
  const broken = applyEdit(FORM, (model) => {
    const manager = stepOf(model, 'manager')
    if (manager === undefined) return
    manager.targets = []
    dropField(model, 'request', 'cost')
  })
  expect(problemsOf(readModel(broken)).map((entry) => entry.words)).toEqual([
    'Manager has no assignee',
    'A condition of Manager reads a field that does not exist: cost',
  ])
})

test('DF-6 a place and a change in words', () => {
  const model = readModel(FORM)
  const form = { model, targetWords: (target: string) => target }
  expect(placeOfPath('/steps/request/sections/trip/fields/cost/required')).toBe(
    'step:request/field:cost'
  )
  expect(placeName(model, 'flow')).toBe('Form settings')
  const change = {
    class: 'structural',
    message: 'changed',
    path: '/steps/request/fields/cost/required',
  }
  expect(changeWords(form, { ...change, after: true as never })).toBe('Cost: Required is now “Yes”')
})
