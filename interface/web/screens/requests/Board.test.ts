import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { BoardStep } from '../../../client/client.js'
import { filterOf } from '../../data/requests.js'
import { Board } from './Board.js'

// #292, VT-7: the board of one form as markup. Each step says how many wait at
// it and the median time that it takes, so the columns show where work waits.

const phone = vi.hoisted(() => ({ is: false }))
const steps = vi.hoisted((): BoardStep[] => [])

vi.mock('../../ui/table.js', async (original) => ({
  ...(await original<object>()),
  usePhone: () => phone.is,
}))
vi.mock('../../data/requests.js', async (original) => ({
  ...(await original<object>()),
  useFormBoard: () => ({ data: { slug: 'travel', version: 1, steps, totals: {} } }),
  useStepRequests: (_filter: object, step?: string) => ({
    data: { items: [], total: step === 'review' ? 12 : 0, counts: { overdue: 3 } },
  }),
}))
// A list to choose from stands in a layer of the page; here its value is enough.
vi.mock('@astryxdesign/core/Selector', () => ({
  Selector: ({ value }: { value: string }) => h('output', undefined, value),
}))

const HOUR = 3_600_000
const step = (key: string, more: Partial<BoardStep> = {}): BoardStep => ({
  key,
  index: 1,
  form: false,
  retired: false,
  waiting: 0,
  overdue: 0,
  passes: 0,
  ...more,
})
steps.push(
  step('request', { form: true }),
  step('review', { waiting: 12, passes: 23, medianMs: 51 * HOUR }),
  step('payment', { passes: 4, medianMs: HOUR }),
  step('archive')
)

const board = (): string =>
  renderToStaticMarkup(
    h(Board, {
      filter: filterOf(new URLSearchParams('form=travel&layout=board')),
      steps: [{ value: 'review', label: 'Cost review' }],
      onStep: () => undefined,
    })
  )
/** The words of one column. */
const column = (page: string, key: string): string =>
  (page.split('data-board-step="').find((part) => part.startsWith(`${key}"`)) ?? '')
    .replace(/^[^>]*>/, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')

test('#292 VT-7 each step of the board says how many wait there and its median time', () => {
  phone.is = false
  const page = board()
  expect(column(page, 'review')).toMatch(/Cost review 12 3 overdue Median time 2 d 3 h/)
  expect(page).toContain('Over the 23 times that a request left this step')
  // The request form is the time of its author, so it has no column (VT-4).
  expect(page).not.toContain('data-board-step="request"')
})

test('#292 VT-7 VT-9 a step with fewer than five passes claims no median, as in the reports', () => {
  phone.is = false
  const page = board()
  for (const key of ['payment', 'archive']) {
    expect(column(page, key)).toContain('Too few for a median')
    expect(column(page, key)).not.toContain('Median time')
  }
  expect(column(page, 'ended'), 'what ended is at no step').not.toContain('median')
})

test('#292 VT-7 on a phone the median time stands with the step that shows', () => {
  phone.is = true
  const page = board()
  expect(page.match(/data-board-step/g)).toHaveLength(1)
  expect(column(page, 'review')).toContain('Median time 2 d 3 h')
})
