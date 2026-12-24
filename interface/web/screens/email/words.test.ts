import { expect, test } from 'vitest'
import type { Mail } from './api.js'
import { failedFirst, templateWords, variableWords } from './words.js'

const mail = (id: string, status: Mail['status'], createdAt: number): Mail => ({
  id,
  status,
  template: 'send-reminder',
  label: 'Email',
  createdAt,
  attempts: 1,
  canResend: status === 'failed',
})

test('SE-1 the emails that did not arrive come first, then the newest', () => {
  const list = [
    mail('a', 'sent', 3),
    mail('b', 'failed', 1),
    mail('c', 'sent', 4),
    mail('d', 'failed', 2),
  ]
  expect(failedFirst(list).map((one) => one.id)).toEqual(['d', 'b', 'c', 'a'])
})

test('SE-2 a template or a variable of a newer server still has a name', () => {
  expect(templateWords('send-weekly-summary').name).toBe('Weekly summary')
  expect(variableWords('cost_center')[0]).toBe('Cost center')
})
