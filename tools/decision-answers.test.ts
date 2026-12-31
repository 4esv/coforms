import { expect, test } from 'vitest'
import type { FlowStep } from '../engine/definition.js'
import { evaluateRules } from '../engine/rules.js'

import { carriedAnswers, readByRules } from '../interface/web/ui/form/model.js'

// FM-2, FM-4: what a decision carries, so that the rules of its step can be read.

const review = {
  key: 'review',
  fields: [
    { key: 'risk', control: 'radio', options: ['High', 'Low'] },
    { key: 'why', control: 'long-text' },
    { key: 'note', control: 'text' },
  ],
  editable: ['risk', 'why', 'note'],
  rules: [
    { when: { '!': [{ '==': [{ var: 'risk' }, 'High'] }] }, effect: 'hide', targets: ['why'] },
  ],
}
const ruled = readByRules({ steps: [{ key: 'request', fields: [] }, review] }, 'review')
const fields = review.fields as Parameters<typeof carriedAnswers>[0]

test('FM-2 a decision says “no answer” for a field that a rule reads, and for no other', () => {
  const answers = carriedAnswers(fields, { note: 'Fine' }, {}, ruled)
  expect(answers).toEqual({ risk: null, note: 'Fine' })
  const step = review as unknown as FlowStep
  expect(evaluateRules(step, answers, 'kim').fields.why?.visible).toBe(false)
  expect(() => evaluateRules(step, { note: 'Fine' }, 'kim')).toThrow('is not in the data')
})
