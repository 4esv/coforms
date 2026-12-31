import { expect, test } from 'vitest'
import { applyEdit, readModel } from '../../../../app/builder/model.js'
import { definitionOf } from '../../forms/starters.js'
import { problemsOf, tabOfProblem } from './problems.js'
import { setAccess } from './shared.js'

const INTAKE = definitionOf('intake', { me: 'ada', second: 0, third: 0, team: 'desk' })
const words = (form: Record<string, unknown>) =>
  problemsOf(readModel(form)).map((entry) => entry.words)

test('FM-3 a field that nobody can fill in is a warning', () => {
  const locked = applyEdit(INTAKE, (model) => setAccess(model, 'triage', 'priority', 'read'))
  expect(words(locked)).toEqual([
    'Nobody can fill in Priority: Triage and the steps after it only show it',
  ])
})

test('a problem names the tab where one repairs it', () => {
  expect(tabOfProblem({ level: 'error', words: '', place: 'step:a/field:b' })).toBe('fields')
  expect(tabOfProblem({ level: 'error', words: '', place: 'step:a' })).toBe('workflow')
  expect(tabOfProblem({ level: 'error', words: '', place: 'step:a', tab: 'fields' })).toBe('fields')
  const [none] = problemsOf(readModel({ schemaVersion: 2, steps: [{ key: 'request' }] }))
  expect(none === undefined ? undefined : tabOfProblem(none)).toBe('fields')
})
