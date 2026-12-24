import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import { type Expectation, readCases } from '../engine/caseFile.js'
import { runCases } from '../engine/cases.js'
import type { FlowDefinition } from '../engine/definition.js'

// DX-6, DR-1, I7: the test cases of a flow. Each test gives a case that is
// wrong in one way and reads what the engine says about it, because a case
// that fails without a reason, or holds when it should not, is worth nothing.

const LIMITED: FlowDefinition = {
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      sections: [
        {
          key: 'cost',
          fields: [
            { key: 'total', control: 'money', required: true },
            { key: 'quote', control: 'text' },
          ],
        },
      ],
      rules: [{ when: { '>': [{ var: 'total' }, 400] }, effect: 'require', targets: ['quote'] }],
    },
    {
      key: 'manager',
      targets: [{ 'manager-of': 'starter' }],
      fields: [{ key: 'total', control: 'money' }],
      outcomes: ['approve', 'send_back'],
      reminderMinutes: 1440,
    },
    {
      key: 'finance',
      targets: [{ team: 'finance' }],
      fields: [{ key: 'code', control: 'text', required: true }],
      editable: ['code'],
      outcomes: ['approve'],
      skipWhen: { '<=': [{ var: 'total' }, 400] },
    },
  ],
}

const WORLD = {
  people: { ana: { manager: 'ben' } },
  teams: { finance: ['bea'] },
  starter: 'ana',
  data: { total: 300 },
}

type Extra = Partial<Omit<Parameters<typeof runCases>[1]['cases'][number], 'expect' | 'name'>>

/** Run one case and return what did not hold. */
function mismatches(expectation: Expectation, extra: Extra = {}, definition = LIMITED) {
  const file = readCases({ ...WORLD, cases: [{ name: 'one', ...extra, expect: expectation }] })
  const [result] = runCases(definition, file)
  expect(result.ok).toBe(result.mismatches.length === 0)
  return result.mismatches
}

test('DX-6 a case that holds has no mismatch', () => {
  expect(
    mismatches(
      {
        route: ['request', 'manager', 'finance'],
        skipped: [],
        who: { manager: ['ben'], finance: ['bea'] },
        outcomes: { manager: ['send_back', 'approve'] },
        fields: { request: { quote: 'required', 'section:cost': 'shown' } },
        emails: [
          { to: 'bea' },
          { to: 'ben', step: 'manager', kind: 'assigned' },
          { to: 'ana', kind: 'completed' },
        ],
        done: true,
      },
      {
        data: { total: 900, quote: 'q' },
        actions: [
          { by: 'ben', outcome: 'approve' },
          { by: 'bea', outcome: 'approve', data: { code: '7' } },
        ],
      }
    )
  ).toEqual([])
})

test('DX-6 a wrong route names the step, its condition and the value it read (WF-1)', () => {
  expect(mismatches({ route: ['request', 'manager', 'finance'] })).toEqual([
    {
      what: 'route',
      expected: 'request, manager, finance',
      got: 'request, manager',
      why: ['finance is skipped when total <= 400; total is 300'],
    },
  ])
  const [skipped] = mismatches({ skipped: ['finance'] }, { data: { total: 900, quote: 'q' } })
  expect(skipped.why).toEqual(['finance runs; it is skipped when total <= 400; total is 900'])
})

test('DX-6 a wrong assignee names the target and why it gave nobody (AS-1)', () => {
  const [nobody] = mismatches({ who: { manager: ['ben'] } }, { starter: 'ben' })
  expect(nobody).toMatchObject({ got: 'none', why: ['ben has no manager in the case file'] })
  const [other] = mismatches({ who: { manager: ['bea'] } })
  expect(other).toMatchObject({ got: 'ben', why: ['manager-of:starter gives ben'] })
})

test('DX-6 a refusal that no one expected is a failure, and says no more than that (FM-4)', () => {
  expect(mismatches({ done: true, emails: [] }, { data: { total: 900 } })).toEqual([
    {
      what: 'submit',
      expected: 'accepted',
      got: 'refused: step request: quote is required',
      why: [],
    },
  ])
})

test('DX-6 an expected refusal must come, at the last action, with its words', () => {
  const over = { data: { total: 900 } }
  expect(mismatches({ refused: true }, over)).toEqual([])
  expect(mismatches({ refused: 'quote is required' }, over)).toEqual([])
  expect(mismatches({ refused: { quote: 'is required' }, at: 'request' }, over)).toEqual([])
  expect(mismatches({ refused: { total: 'is required' } }, over)).toHaveLength(1)
  expect(mismatches({ refused: true })[0]).toMatchObject({ what: 'submit', got: 'accepted' })
  const early = mismatches(
    { refused: true },
    {
      actions: [
        { by: 'bea', outcome: 'approve' },
        { by: 'ben', outcome: 'approve' },
      ],
    }
  )
  expect(early[0]).toMatchObject({
    what: 'action 1, bea: approve',
    got: 'refused: step manager: bea is not an assignee',
  })
})

test('DX-6 an outcome that the step does not have is refused (WF-2)', () => {
  const [wrong] = mismatches({ done: true }, { actions: [{ by: 'ben', outcome: 'reject' }] })
  expect(wrong.got).toBe('refused: step manager has no outcome reject; it has approve, send_back')
})

test('DX-6 the state of a field names the rules that touch it (FM-2)', () => {
  const [state] = mismatches({ fields: { request: { quote: 'required' } } })
  expect(state).toEqual({
    what: 'quote on request',
    expected: 'required',
    got: 'optional',
    why: ['rule: require when total > 400; total is 300'],
  })
})

test('DX-6 a send back, a new submit and a reminder send the emails of a live run (SE-2, SE-3)', () => {
  const actions = [
    { by: 'ben', outcome: 'send_back', comment: 'Add the hotel' },
    { by: 'ana', data: { total: 350 } },
  ]
  const emails = [
    { to: 'ben', kind: 'assigned' },
    { to: 'ana', kind: 'sent back', step: 'request' },
    { to: 'ben', kind: 'assigned' },
    { to: 'ben', kind: 'reminder' },
  ] as const
  expect(mismatches({ at: 'manager', emails }, { actions, after: 'P1D' })).toEqual([])
  const [short] = mismatches({ emails: emails.slice(0, 2) }, { actions })
  expect(short.expected).toBe('assigned to ben\nsent back to ana (request)')
  expect(short.got).toBe(
    'assigned to ben (manager)\nsent back to ana (request)\nassigned to ben (manager)'
  )
})

test('DX-6 a case file with a word it does not know is refused with its place', () => {
  const one = (body: object) => () => readCases({ ...WORLD, cases: [body] })
  expect(one({ name: 'a', expect: { rout: [] } })).toThrow('cases[0].expect has no rout; it can')
  expect(one({ name: 'a', expect: { fields: { request: { quote: 'needed' } } } })).toThrow(
    'cases[0].expect.fields.request.quote is "needed"; it can be shown'
  )
  expect(one({ name: 'a', after: 'P1M', expect: {} })).toThrow('cases[0].after takes an ISO 8601')
  expect(one({ name: 'a' })).toThrow('cases[0].expect is missing')
  expect(() => readCases({ cases: [{ name: 'a', expect: {} }] })).toThrow('has no starter')
  expect(() => mismatches({ at: 'legal' })).toThrow(
    'the flow has no step legal; it has request, manager, finance'
  )
})

test('DX-6 the schema of a case file and its reader know the same words', () => {
  const read = (path: string) =>
    JSON.parse(readFileSync(join(import.meta.dirname, '..', path), 'utf8'))
  const valid = new Ajv2020({ strict: false }).compile(read('schemas/cases/v1.json'))
  const example = read('examples/event-proposal.cases.json')
  expect(valid(example), JSON.stringify(valid.errors)).toBe(true)
  expect(() => readCases(example)).not.toThrow()

  const full = {
    ...WORLD,
    groups: { all: ['ana'] },
    cases: [
      {
        name: 'a',
        starter: 'ana',
        data: {},
        after: 'PT90M',
        actions: [{ by: 'ben', outcome: 'approve', data: {}, comment: '', to: 'request' }],
        expect: {
          route: [],
          skipped: [],
          who: {},
          outcomes: {},
          fields: { request: { quote: ['shown', 'optional'] } },
          emails: [{ to: 'ben', step: 'manager', kind: 'unroutable' }],
          at: 'manager',
          done: false,
          refused: { quote: 'is required' },
        },
      },
    ],
  }
  expect(valid(full), JSON.stringify(valid.errors)).toBe(true)
  expect(() => readCases(full)).not.toThrow()
  const strange = [
    { ...full, extra: 1 },
    { ...full, cases: [{ ...full.cases[0], extra: 1 }] },
    { ...full, cases: [{ ...full.cases[0], after: 'P' }] },
    { ...full, cases: [{ ...full.cases[0], expect: { refused: false } }] },
    { ...full, cases: [{ ...full.cases[0], expect: { emails: [{ kind: 'other' }] } }] },
  ]
  for (const body of strange) {
    expect(valid(body), JSON.stringify(body)).toBe(false)
    expect(() => readCases(body), JSON.stringify(body)).toThrow(/^cases: /)
  }
})

test('FM-2 a rule that asks who reads the form gets the person at the step, as on a server', () => {
  const hidden = { when: { '==': [{ var: 'context.user' }, 'ana'] }, effect: 'hide' } as const
  const definition: FlowDefinition = {
    ...LIMITED,
    steps: LIMITED.steps.map((step) =>
      step.key === 'finance' ? step : { ...step, rules: [{ ...hidden, targets: ['total'] }] }
    ),
  }
  const fields = { request: { total: 'hidden' }, manager: { total: 'shown' } } as const
  expect(mismatches({ fields }, {}, definition)).toEqual([])
})
