import { expect, test } from 'vitest'
import {
  addField,
  fieldOf,
  fieldsInOrder,
  pasteFields,
  stepOf,
} from '../../../../app/builder/edits.js'
import { applyEdit, type BuilderModel, readModel } from '../../../../app/builder/model.js'
import { definitionOf } from '../../forms/starters.js'
import { accessOf, setAccess } from '../state/shared.js'
import { hiddenLater, showsAll, showTo } from './follow.js'

// FM-3: who decides sees what was asked. A field that somebody adds to the
// request form reaches the steps that show every answer so far.

const APPROVAL = definitionOf('levels', { me: 'ada', second: 5000, third: 50_000, team: '' })
const add = (
  form: Record<string, unknown>,
  step = 'request',
  control: 'money' | 'static' = 'money'
) =>
  applyEdit(form, (model: BuilderModel) => {
    const later = showsAll(model, step)
    const key = addField(model, step, control, 'abc123')
    showTo(model, later, [key])
  })
const access = (form: Record<string, unknown>, key = 'field_abc123') =>
  readModel(form).steps.map((step) => accessOf(step, key))

test('FM-3 a new field of the request shows to everybody who approves', () => {
  const next = add(APPROVAL)
  expect(access(next)).toEqual(['edit', 'read', 'read', 'read'])
  const manager = stepOf(readModel(next), 'manager_approval')
  if (manager === undefined) throw new Error('no manager')
  expect(
    fieldsInOrder(manager).map((field) => field.key),
    'where the form asks it'
  ).toEqual(['subject', 'amount', 'cost_center', 'reason', 'attachment', 'field_abc123'])
  expect(fieldOf(manager, 'field_abc123')?.required).toBe(false)
})

test('FM-3 a step that hides an answer on purpose does not get the new one', () => {
  const some = applyEdit(APPROVAL, (model) =>
    setAccess(model, 'finance_approval', 'reason', 'hidden')
  )
  const next = add(some)
  expect(access(next)).toEqual(['edit', 'read', 'hidden', 'read'])
  expect(hiddenLater(readModel(next), 'field_abc123')).toBe(1)
  expect(hiddenLater(readModel(next), 'amount')).toBe(0)
})

test('FM-3 a field of an approval shows to the steps after it, and a text to read stays', () => {
  expect(access(add(APPROVAL, 'finance_approval'))).toEqual(['hidden', 'hidden', 'edit', 'read'])
  expect(access(add(APPROVAL, 'request', 'static')).slice(1)).toEqual([
    'hidden',
    'hidden',
    'hidden',
  ])
})

test('FM-3 pasted fields follow as well', () => {
  const next = applyEdit(APPROVAL, (model) => {
    const later = showsAll(model, 'request')
    const [subject] = stepOf(model, 'request')?.fields ?? []
    if (subject === undefined) throw new Error('no field')
    showTo(model, later, pasteFields(model, 'request', [subject]))
  })
  expect(access(next, 'subject_2')).toEqual(['edit', 'read', 'read', 'read'])
})
