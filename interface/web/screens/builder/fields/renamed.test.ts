import { expect, test } from 'vitest'
import { stepOf } from '../../../../app/builder/edits.js'
import { applyEdit, readModel } from '../../../../app/builder/model.js'
import { problemsOf } from '../state/problems.js'
import { optionRenamed, renameOption } from './options.js'

const FORM = {
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: [
        {
          key: 'fund',
          control: 'select',
          label: 'Fund',
          options: ['Grant', 'Gift', 'State'],
          required: true,
          default: 'Grant',
        },
        { key: 'award', control: 'text', label: 'Award' },
      ],
      rules: [
        {
          when: { '!': [{ '==': [{ var: 'fund' }, 'Grant'] }] },
          effect: 'hide',
          targets: ['award'],
        },
      ],
    },
    {
      key: 'sponsored',
      targets: [{ team: 'research' }],
      outcomes: ['approve'],
      skipWhen: { '!': [{ in: [{ var: 'fund' }, ['Grant', 'Gift']] }] },
    },
  ],
} as Record<string, unknown>
const spelled = (form: Record<string, unknown>, options: readonly string[]) =>
  applyEdit(form, (model) => {
    const [fund] = stepOf(model, 'request')?.fields ?? []
    if (fund !== undefined) fund.options = options.join('\n')
  })

test('FM-1 WF-1 a condition follows an option that gets another name', () => {
  const next = applyEdit(spelled(FORM, ['Sponsored award', 'Gift', 'State']), (model) =>
    renameOption(model, 'fund', 'Grant', 'Sponsored award')
  )
  const [request, sponsored] = next.steps as Record<string, unknown>[]
  expect(sponsored?.skipWhen).toEqual({
    '!': [{ in: [{ var: 'fund' }, ['Sponsored award', 'Gift']] }],
  })
  expect(JSON.stringify(request?.rules)).toContain('"Sponsored award"')
  expect(JSON.stringify(request?.fields)).toContain('"default":"Sponsored award"')
  expect(problemsOf(readModel(next))).toEqual([])
})

test('FM-1 WF-1 a condition that reads an option that is gone is a warning', () => {
  const words = problemsOf(readModel(spelled(FORM, ['Gift', 'State']))).map((entry) => [
    entry.level,
    entry.words,
    entry.place,
  ])
  expect(words).toEqual([
    [
      'warning',
      'A condition of Award reads “Grant”, which Fund does not offer',
      'step:request/field:award',
    ],
    [
      'warning',
      'A condition of Sponsored reads “Grant”, which Fund does not offer',
      'step:sponsored',
    ],
  ])
})

test('FM-1 only another spelling of the row that a person was in is a new name', () => {
  const before = ['Grant', 'Gift']
  expect(optionRenamed(before, ['Award', 'Gift'], 'Grant', 'Award')).toBe(true)
  expect(optionRenamed(before, ['Grant', 'Gift'], 'Grant', 'Grant')).toBe(false)
  expect(optionRenamed(before, ['Gift'], 'Grant', 'Gift'), 'the row was removed').toBe(false)
  expect(optionRenamed(before, ['Gift', 'Award'], 'Grant', 'Gift'), 'it moved').toBe(false)
  expect(optionRenamed(before, ['Gift'], 'Grant', ''), 'it was emptied').toBe(false)
})
