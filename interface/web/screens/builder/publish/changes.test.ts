import { describe, expect, it } from 'vitest'
import type { AttributedChange } from '../../../../client/client.js'
import { sentencesOf } from './changes.js'

const before = {
  schemaVersion: 2,
  undoHours: 24,
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: [
        { key: 'total', control: 'money', label: 'Total', required: true },
        { key: 'kind', control: 'select', label: 'Kind', options: ['A', 'B'] },
        { key: 'note', control: 'text', label: 'Note' },
      ],
    },
    {
      key: 'finance',
      targets: [{ user: 'u1' }],
      fields: [{ key: 'total', control: 'money', label: 'Total' }],
      outcomes: ['approve', 'reject'],
      transitions: { reject: { end: 'rejected' } },
      deadlineMinutes: 1440,
    },
  ],
}
const next = structuredClone(before) as unknown as {
  steps: Record<string, unknown>[]
  undoHours: number
}
const [request, finance] = next.steps as [Record<string, unknown>, Record<string, unknown>]
request.fields = [
  { key: 'total', control: 'money', label: 'Total cost', required: true },
  { key: 'kind', control: 'select', label: 'Kind', options: ['A', 'C'], required: true },
]
finance.fields = [{ key: 'total', control: 'money', label: 'Total cost' }]
finance.deadlineMinutes = 2880
finance.skipWhen = { '<': [{ var: 'total' }, 500] }
finance.transitions = { reject: { end: 'rejected', comment: 'required' } }
next.steps.push({
  key: 'committee',
  targets: [{ user: 'u2' }],
  outcomes: ['approve'],
  skipWhen: { '<=': [{ var: 'total' }, 50000] },
  deadlineMinutes: 4320,
  escalationTargets: [{ user: 'u1' }],
})

// What the server answers for these two (engine/edit.ts).
const changes = [
  { class: 'structural', message: 'a step was added: committee', path: '/steps/committee' },
  {
    class: 'structural',
    message: 'a field was removed from step request: note',
    path: '/steps/request/fields/note',
  },
  {
    class: 'edit',
    message: 'the label of field total in step request changed',
    path: '/steps/request/fields/total/label',
    before: 'Total',
    after: 'Total cost',
  },
  {
    class: 'structural',
    message: 'the required setting of field kind in step request was added',
    path: '/steps/request/fields/kind/required',
    after: true,
  },
  {
    class: 'edit',
    message: 'an option was added to field kind in step request: C',
    path: '/steps/request/fields/kind/options',
    before: ['A', 'B'],
    after: ['A', 'C'],
  },
  {
    class: 'edit',
    message: 'an option was removed from field kind in step request: B',
    path: '/steps/request/fields/kind/options',
    before: ['A', 'B'],
    after: ['A', 'C'],
  },
  {
    class: 'structural',
    message: 'a field was added to step finance: skipWhen',
    path: '/steps/finance/skipWhen',
    after: { '<': [{ var: 'total' }, 500] },
  },
  {
    class: 'edit',
    message: 'the label of field total in step finance changed',
    path: '/steps/finance/fields/total/label',
    before: 'Total',
    after: 'Total cost',
  },
  {
    class: 'structural',
    message: 'the deadlineMinutes of step finance changed',
    path: '/steps/finance/deadlineMinutes',
    before: 1440,
    after: 2880,
  },
  {
    class: 'structural',
    message: 'where the outcome reject of step finance leads changed',
    path: '/steps/finance/transitions/reject',
    before: { end: 'rejected' },
    after: { end: 'rejected', comment: 'required' },
  },
] as unknown as readonly AttributedChange[]
const names: Readonly<Record<string, string>> = { u1: 'Ada', u2: 'Bo' }
const said = sentencesOf(
  changes.map((change) => ({ ...change, actor: 'me', at: 1 })),
  before,
  next,
  (target) => names[target] ?? target
)

describe('the changes between two versions', () => {
  it('says each once, in words, with its author', () => {
    const words = said.map((entry) => entry.words)
    expect(words).toContain('“Total” is now called “Total cost”')
    expect(words.filter((text) => text.includes('now called'))).toHaveLength(1)
    expect(words).toContain('Finance is now due after 2 days')
    expect(words).toContain('Finance is now skipped when Total cost is under 500.00')
    expect(words).toContain('“Reject” in Finance now requires a comment')
    expect(words).toContain(
      'Committee is a new step after Finance, for Bo. It is skipped when Total cost is at most 50,000.00. It is due after 3 days, and then also goes to Ada'
    )
    expect(said.every((entry) => entry.actor === 'me')).toBe(true)
  })

  it('puts what breaks something first and says what follows', () => {
    const breaking = said.filter((entry) => entry.breaks !== undefined)
    expect(said.slice(0, breaking.length)).toEqual(breaking)
    expect(breaking.map((entry) => entry.words).sort()).toEqual([
      '“Kind” is now required',
      '“Kind” no longer offers “B”',
      '“Note” is removed',
    ])
  })

  it('holds both values for a comparison', () => {
    const due = said.find((entry) => entry.words.startsWith('Finance is now due'))
    expect([due?.before, due?.after]).toEqual(['1 day', '2 days'])
  })
})
