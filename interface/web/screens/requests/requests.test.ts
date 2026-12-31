import { describe, expect, it } from 'vitest'
import type { RequestRow } from '../../data/requests.js'
import { answerFields, columnsOf } from './columns.js'
import { planOf, planWords, sumWords } from './plan.js'
import { settle } from './useSteady.js'

const row = (id: string, subject = id): RequestRow => ({ id, subject }) as RequestRow
const ids = (rows: readonly RequestRow[]): string => rows.map((entry) => entry.id).join('')

describe('a list that does not jump', () => {
  it('keeps new requests behind one line and changes a row in its place', () => {
    const next = settle([row('b'), row('a')], [row('c'), row('b', 'changed'), row('a')], 1)
    expect(ids(next.rows)).toBe('ba')
    expect(next.rows[0]?.subject).toBe('changed')
    expect(next.fresh).toBe(1)
  })

  it('lets a row go that left the list, and shows what came up in its place', () => {
    const next = settle([row('b'), row('a')], [row('a'), row('z')], -1)
    expect(ids(next.rows)).toBe('az')
    expect(next.fresh).toBe(0)
  })
})

describe('the columns', () => {
  const definition = {
    steps: [
      {
        sections: [
          {
            fields: [
              { key: 'title', label: 'Title', control: 'text' },
              { key: 'help', label: 'Read this', control: 'static' },
              { key: 'total', label: 'Total', control: 'money' },
            ],
          },
        ],
      },
      {
        sections: [
          {
            fields: [
              { key: 'total', control: 'money' },
              { key: 'note', control: 'long-text' },
            ],
          },
        ],
      },
    ],
  }
  const shown = (options: Partial<Parameters<typeof columnsOf>[0]>): string =>
    columnsOf({ view: 'all', form: '', fields: [], ...options })
      .filter((column) => column.hidden !== true)
      .map((column) => column.key)
      .join(' ')

  it('never show a column that says the same in each row of a view', () => {
    expect(shown({})).toBe('number subject form status assignee due requester')
    expect(shown({ view: 'assigned' })).toBe(
      'number subject form status amount due requester waiting'
    )
    expect(shown({ view: 'mine' })).toBe('number subject form status assignee due')
  })

  it('offer the answers of the chosen form, the amount at first', () => {
    const fields = answerFields(definition)
    expect(fields.map((field) => field.key)).toEqual(['title', 'total'])
    expect(shown({ form: 'purchase', fields })).toBe(
      'number subject status assignee field:total due requester'
    )
  })

  it('never show the amount of a form twice', () => {
    const fields = answerFields(definition)
    const all = (form: string, answers: typeof fields): readonly string[] =>
      columnsOf({ view: 'assigned', form, fields: answers }).map((column) => column.key)
    expect(all('', [])).toContain('amount')
    expect(all('purchase', fields)).not.toContain('amount')
  })

  it('stand as a saved view keeps them', () => {
    expect(shown({ saved: ['number', 'subject', 'due', 'status'] })).toBe(
      'number subject due status'
    )
  })
})

describe('what an action leaves out', () => {
  const open = (id: string, over: object = {}): RequestRow =>
    ({
      id,
      state: 'waiting',
      flowSlug: 'travel',
      version: 1,
      currentStep: 'manager',
      starter: { id: 'someone' },
      assignees: [{ id: 'me' }],
      ...over,
    }) as unknown as RequestRow
  const context = {
    me: 'me',
    can: () => false,
    ask: (entry: RequestRow) => ({
      approves: entry.currentStep !== 'review',
      answers: entry.currentStep === 'finance',
    }),
  }

  it('is said before it runs, with a number for each reason', () => {
    const plan = planOf(
      'approve',
      [
        open('a'),
        open('b', { state: 'done' }),
        open('c', { holder: { id: 'other' } }),
        open('d', { currentStep: 'review' }),
        open('e', { currentStep: 'finance' }),
        open('f', { holder: { id: 'me' } }),
      ],
      context
    )
    expect(ids(plan.can)).toBe('af')
    expect(planWords('approve', plan)).toBe(
      '2 of 6 can be approved. 1 is closed, 1 is not assigned to you, 1 asks for another decision than an approval, 1 needs an answer first.'
    )
  })

  it('is one sentence for one request, and nothing when all can', () => {
    const refused = planOf('approve', [open('a', { state: 'done' })], context)
    expect(planWords('approve', refused)).toBe('The request is closed.')
    expect(planWords('approve', planOf('approve', [open('a')], context))).toBeUndefined()
    expect(planWords('reassign', planOf('reassign', [open('a'), open('b')], context))).toBe(
      '0 of 2 can be reassigned. 2 are not yours to change.'
    )
  })

  it('sends a person who is in two parts of a step to the request (#317, WF-6)', () => {
    const part = (key: string, state = 'waiting') => ({ key, state, assignees: [{ id: 'me' }] })
    const both = open('a', { parts: [part('legal'), part('finance')] })
    const one = open('b', { parts: [part('legal'), part('finance', 'approved')] })
    const plan = planOf('approve', [both, one], context)
    expect(ids(plan.can)).toBe('b')
    expect(planWords('approve', plan)).toBe(
      '1 of 2 can be approved. 1 waits for you in two parts, so open it.'
    )
  })

  it('leaves the answer to the server while the form is not read', () => {
    const unknown = { ...context, ask: () => undefined }
    expect(planOf('approve', [open('a', { currentStep: 'review' })], unknown).can).toHaveLength(1)
  })
})

describe('what one approval of several is worth', () => {
  const worth = (value?: number, currency?: string): RequestRow =>
    ({
      id: String(value),
      ...(value === undefined
        ? {}
        : { amount: { value, ...(currency === undefined ? {} : { currency }) } }),
    }) as RequestRow

  it('is one sum, and names the requests that have no amount', () => {
    expect(sumWords([worth(62_592, 'USD'), worth(539, 'USD')])).toBe('$63,131.00 in all')
    expect(sumWords([worth(100, 'USD'), worth(), worth(50, 'USD')])).toBe(
      '$150.00 in all, 1 request without an amount'
    )
  })

  it('is no sum of one amount, of none, or of two currencies', () => {
    expect(sumWords([worth(100, 'USD'), worth()])).toBeUndefined()
    expect(sumWords([])).toBeUndefined()
    expect(sumWords([worth(100, 'USD'), worth(100, 'EUR')])).toBeUndefined()
    expect(sumWords([worth(100, 'USD'), worth(100)])).toBeUndefined()
  })
})
