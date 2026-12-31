import { expect, test } from 'vitest'
import { evaluate as decide } from '../engine/condition.js'
import { readsOf } from '../interface/app/builder/edits.js'
import {
  applyEdit,
  type Condition,
  conditionOf,
  readModel,
  treeOf,
} from '../interface/app/builder/model.js'
import {
  firstRow,
  opsOf,
  readableIn,
  rowsOf,
  unrowed,
} from '../interface/web/screens/builder/fields/rows.js'
import { conditionSentence } from '../interface/web/screens/builder/state/places.js'
import { problemsOf } from '../interface/web/screens/builder/state/problems.js'
import { evaluate } from '../interface/web/ui/form/model.js'

const FORM = {
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: [
        { key: 'project', control: 'text', label: 'Project' },
        { key: 'sponsor', control: 'text', label: 'Sponsor' },
        { key: 'total', control: 'money', label: 'Total' },
      ],
    },
    {
      key: 'review',
      targets: [{ 'manager-of': 'starter' }],
      fields: [{ key: 'risk', control: 'radio', label: 'Risk', options: ['High', 'Low'] }],
      editable: ['risk'],
      outcomes: ['approve'],
    },
  ],
} as Record<string, unknown>
const model = readModel(FORM)

test('FM-2 a condition asks whether a field has an answer', () => {
  const project = readableIn(model, 0)[0]
  expect(opsOf(project).map((op) => op[1])).toContain('is answered')
  const given = unrowed({ left: 'project', op: 'answered', right: '' })
  const empty = unrowed({ left: 'project', op: 'unanswered', right: '' })
  for (const [value, has] of [
    ['Atlas', true],
    ['', false],
    [null, false],
  ] as const) {
    expect(decide(treeOf(given) as never, { project: value }), String(value)).toBe(has)
    expect(decide(treeOf(empty) as never, { project: value })).toBe(!has)
    expect(evaluate(treeOf(given), { project: value })).toBe(has)
  }
  expect(conditionSentence(model, given)).toBe('Project is answered')
  expect(conditionSentence(model, empty)).toBe('Project is not answered')
  // It comes back from the definition as the row that it was.
  const read = conditionOf(JSON.parse(JSON.stringify(treeOf(empty))))
  expect(rowsOf(read)).toEqual([{ left: 'project', op: 'unanswered', right: '' }])
  expect(readsOf(read), 'the field is known to be in use').toEqual(['project'])
})

test('FM-2 an amount is compared, since nought is an answer too', () => {
  const total = readableIn(model, 0).find((entry) => entry.key === 'total')
  expect(opsOf(total).map(([op]) => op)).not.toContain('answered')
})

test('FM-2 a condition offers what was asked by then, and never the field itself', () => {
  expect(readableIn(model, 0, 'project').map((entry) => entry.key)).toEqual(['sponsor', 'total'])
  expect(readableIn(model, 1).map((entry) => entry.key)).toEqual([
    'project',
    'sponsor',
    'total',
    'risk',
  ])
  expect(firstRow(model, 0, 'sponsor')).toEqual({ left: 'project', op: 'answered', right: '' })
  expect(firstRow(model, 1, 'project')).toEqual({ left: 'risk', op: '==', right: 'High' })
})

const withRule = (when: Condition) =>
  problemsOf(
    readModel(
      applyEdit(FORM, (held) => {
        held.steps[0]?.rules.push({ when, effect: 'require', targets: 'sponsor' })
      })
    )
  ).map((entry) => [entry.level, entry.words, entry.place])

test('FM-2 a condition that cannot be decided is a problem with a place', () => {
  const place = 'step:request/field:sponsor'
  expect(withRule({ kind: 'compare', op: '==', left: 'project', right: '' })).toEqual([
    ['warning', 'A condition of Sponsor compares Project with nothing', place],
  ])
  expect(withRule({ kind: 'compare', op: '==', left: 'risk', right: 'High' })).toEqual([
    ['error', 'A condition of Sponsor reads Risk, which a later step asks', place],
  ])
  expect(withRule(unrowed({ left: 'project', op: 'answered', right: '' }))).toEqual([])
})
