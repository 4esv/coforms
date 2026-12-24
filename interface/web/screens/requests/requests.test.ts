import { describe, expect, it } from 'vitest'
import type { RequestRow } from '../../data/requests.js'
import { answerFields, columnsOf } from './columns.js'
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
    expect(shown({})).toBe('number subject form status assignee requester updated due')
    expect(shown({ view: 'assigned' })).toBe('number subject form status requester waiting due')
    expect(shown({ view: 'mine' })).toBe('number subject form status assignee submitted due')
  })

  it('offer the answers of the chosen form, the amount at first', () => {
    const fields = answerFields(definition)
    expect(fields.map((field) => field.key)).toEqual(['title', 'total'])
    expect(shown({ form: 'purchase', fields })).toBe(
      'number subject status assignee requester field:total updated due'
    )
  })

  it('stand as a saved view keeps them', () => {
    expect(shown({ saved: ['number', 'subject', 'due', 'status'] })).toBe(
      'number subject due status'
    )
  })
})
