import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { RequestRow } from '../../data/requests.js'
import { Subjects } from './Subjects.js'

// VT-13, FM-1: the dialog of an action on several requests, as a page draws it.

vi.mock('../../ui/phone.js', () => ({ usePhone: () => false }))

const rows = (many: number): readonly RequestRow[] =>
  Array.from(
    { length: many },
    (_, index) =>
      ({
        id: `i-${index}`,
        number: `REQ-${1001 + index}`,
        subject: `Purchase ${index}`,
        currentStep: 'manager',
        steps: [{ key: 'manager', label: 'Manager approval', state: 'unopened' }],
        amount: { value: 1000 + index, currency: 'USD' },
      }) as unknown as RequestRow
  )

const draw = (many: number): string =>
  renderToStaticMarkup(createElement(Subjects, { rows: rows(many) }))

test('VT-13 nobody approves a request that the dialog did not show', () => {
  const drawn = draw(20)
  for (const { number } of rows(20)) expect(drawn).toContain(number)
  // It scrolls, so the keyboard can reach the end of it.
  expect(drawn).toContain('tabindex="0"')
  expect(draw(3)).not.toContain('tabindex')
})

test('VT-13 FM-1 each request says what it is worth, and all of them what they come to', () => {
  const drawn = draw(3)
  expect(drawn).toContain('$1,002.00')
  expect(drawn).toContain('$3,003.00 in all')
})
