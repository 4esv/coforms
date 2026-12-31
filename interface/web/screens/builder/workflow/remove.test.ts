import { expect, test } from 'vitest'
import { stepOf } from '../../../../app/builder/edits.js'
import { applyEdit, readModel } from '../../../../app/builder/model.js'
import { definitionOf } from '../../forms/starters.js'
import { problemsOf } from '../state/problems.js'
import { accessOf, setAccess } from '../state/shared.js'
import { removeWithFields } from './acts.js'

// WF-1, FM-3: what goes with a step that is deleted, and what stays.

const INTAKE = definitionOf('intake', { me: 'ada', second: 0, third: 0, team: 'desk' })
const keys = (form: Record<string, unknown>, step: string) =>
  stepOf(readModel(form), step)?.fields.map((field) => field.key)
const words = (form: Record<string, unknown>) =>
  problemsOf(readModel(form)).map((entry) => entry.words)

test('FM-3 the fields that only the deleted step asks go with it', () => {
  let gone = 0
  const next = applyEdit(INTAKE, (model) => {
    gone = removeWithFields(model, 'triage')
  })
  expect(gone).toBe(2)
  expect(keys(next, 'work')).toEqual([
    'subject',
    'category',
    'description',
    'attachment',
    'resolution',
  ])
  expect(words(next)).toEqual([])
})

test('FM-3 a field that a later step fills in too stays there', () => {
  const both = applyEdit(INTAKE, (model) => setAccess(model, 'work', 'priority', 'edit'))
  let gone = 0
  const next = applyEdit(both, (model) => {
    gone = removeWithFields(model, 'triage')
  })
  expect(gone).toBe(1)
  expect(keys(next, 'work')).toContain('priority')
  expect(accessOf(stepOf(readModel(next), 'work') as never, 'priority')).toBe('edit')
})
