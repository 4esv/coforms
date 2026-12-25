import { expect, test } from 'vitest'
import type { AuditChange, AuditEntry } from '../../../client/client.js'
import {
  detailOf,
  differenceOf,
  differencesOf,
  foldClaims,
  nameFor,
  objectOf,
  periods,
} from './words.js'

const ANA = '6fc93dc2-d1f8-4b2f-8cf6-62904aa3a596'
const GROUP = '63e4852e-1597-4a8f-9f18-793112117e40'
const names = { [ANA]: 'Ana Whitfield', [GROUP]: 'Faculty and staff' }
const entry = (more: Partial<AuditEntry>): AuditEntry => ({
  seq: 7,
  at: 0,
  type: 'config.definition.published@1',
  kind: 'forms',
  action: 'Published a form',
  target: { type: 'form', id: 'travel', label: 'Travel' },
  ...more,
})

test('A8 a changed condition reads as a sentence on both sides, and counts as routing', () => {
  const change = differenceOf({
    message: 'the condition of step cost_review changed',
    path: '/steps/cost_review/skipWhen',
    before: { '<=': [{ var: 'total' }, 1000] },
    after: { '<=': [{ var: 'total' }, 2000] },
  })
  expect(change).toEqual({
    title: 'When Cost review is skipped',
    before: ['Total is at most 1,000'],
    after: ['Total is at most 2,000'],
    routing: true,
  })
})

test('A8 of a list of rules only the ones that differ show', () => {
  const rule = (amount: number) => ({
    when: { '>': [{ var: 'total' }, amount] },
    effect: 'require',
    targets: ['itinerary'],
  })
  const same = {
    when: { '==': [{ var: 'region' }, 'Abroad'] },
    effect: 'show',
    targets: ['country'],
  }
  const change = differenceOf({
    message: 'the rules of step request changed',
    path: '/steps/request/rules',
    before: [same, rule(1000)] as never,
    after: [same, rule(2000)] as never,
  })
  expect(change.before).toEqual(['Require Itinerary when Total is over 1,000'])
  expect(change.after).toEqual(['Require Itinerary when Total is over 2,000'])
})

test('A8 what changes who gets a request comes before a label', () => {
  const row = entry({
    changes: [
      {
        message: 'the label of field a in step b changed',
        path: '/steps/b/sections/s/fields/a/label',
      },
      {
        message: 'the targets of step b changed',
        path: '/steps/b/targets',
        after: [{ user: ANA }] as never,
      },
    ],
  })
  expect(differencesOf(row, names).map((one) => one.title)).toEqual(['Who acts at B', 'Label of A'])
  expect(detailOf(row, names)).toBe('Who acts at B: Nobody → Ana Whitfield, and 1 more')
})

test('A8 a grant names abilities, the team or group that got them, and the form', () => {
  const grant = entry({
    type: 'config.grant.changed@1',
    action: 'Granted access',
    target: { type: 'person', id: `group:${GROUP}`, label: `group:${GROUP}` },
    before: ['flow.read'],
    after: ['flow.read', 'instance.start', 'step.outcome:send_back'],
  })
  expect(objectOf(grant, names)).toMatchObject({ label: 'Faculty and staff', kind: 'Group' })
  expect(detailOf(grant, names, 'Travel')).toBe('Travel: Start a request, Return for changes')
  expect(
    objectOf({ ...grant, target: { type: 'person', id: 'payables', label: 'payables' } }, {})
  ).toMatchObject({ label: 'Payables team', kind: 'Team' })
})

test('A8 a team change names who came and who went', () => {
  const change = entry({ type: 'config.team.changed@1', before: [], after: [ANA] })
  expect(detailOf(change, names)).toBe('Ana Whitfield')
  expect(nameFor(GROUP.replace('6', '7'), {})).toBe('Unknown person')
})

test('AS-8 A8 a change of an absence says who stands in, for which days and forms', () => {
  const [from, until] = [Date.UTC(2026, 6, 1), Date.UTC(2026, 6, 15)]
  const set = { person: 'x', standIn: ANA, from, until, flows: ['*'] }
  const row = entry({ type: 'config.absence.changed@1', after: set as never })
  expect(differencesOf(row, names).map((one) => one.title)).toEqual([
    'Stand-in',
    'Away from',
    'Away until',
    'Forms',
  ])
  expect(detailOf(row, names)).toBe('Stand-in: Ana Whitfield, and 3 more')
  const earlier = { ...row, before: set as never, after: { ...set, until: from + 60_000 } as never }
  expect(differencesOf(earlier, names).map((one) => one.title)).toEqual(['Away until'])
})

test('A8 what happened to a request says the outcome, the step and the words', () => {
  const done = entry({ type: 'step.completed@1', step: 'manager_approval', outcome: 'approve' })
  expect(detailOf(done)).toBe('Manager approval')
  expect(detailOf({ ...done, comment: 'Within budget' })).toBe('Manager approval: “Within budget”')
})

test('A8 last month is a whole month, also in January', () => {
  const at = (now: Date) => periods(now.getTime()).find((one) => one.label === 'Last month')?.range
  expect(at(new Date(2026, 11, 24, 12))).toEqual({ start: '2026-11-01', end: '2026-11-30' })
  expect(at(new Date(2027, 0, 31, 12))).toEqual({ start: '2026-12-01', end: '2026-12-31' })
})

test('A8 a claim that a decision made by itself is no row of its own, and one before it is', () => {
  const base = { target: { type: 'request' as const, id: 'r1', label: 'REQ-1' }, step: 'finance' }
  const by = (id: string) => ({ actor: { id, displayName: id } })
  const rows = [
    entry({ ...base, ...by('a'), seq: 9, at: 100_000, type: 'step.completed@1' }),
    entry({ ...base, ...by('a'), seq: 8, at: 99_800, type: 'step.claimed@1' }),
    entry({ ...base, ...by('b'), seq: 7, at: 99_700, type: 'step.claimed@1' }),
    entry({ ...base, ...by('a'), seq: 6, at: 50_000, type: 'step.claimed@1' }),
  ]
  const folded = foldClaims(rows)
  expect(folded.rows.map((row) => row.seq)).toEqual([9, 7, 6])
  expect(folded.claims.get(9)?.seq).toBe(8)
})

test('#317 WF-6 a change of a part names the step, the part and both sides', () => {
  const at = '/steps/review/parts/finance'
  const change = (path: string, message: string, before?: unknown, after?: unknown) =>
    differenceOf({ path, message, before, after } as AuditChange)
  expect(change(at, 'a part was added to step review: finance')).toEqual({
    title: 'Part added to Review: Finance',
    before: [],
    after: [],
    routing: true,
  })
  const condition = { '<=': [{ var: 'amount' }, 500] }
  expect(change(`${at}/skipWhen`, 'changed', undefined, condition)).toMatchObject({
    title: 'When Review: Finance is skipped',
    before: ['Never'],
    routing: true,
  })
  expect(change(`${at}/fields`, 'changed', undefined, ['amount'])).toMatchObject({
    title: 'What people see at Review: Finance',
    before: ['Every field of the step'],
    after: ['Amount'],
  })
  const parts = [{ key: 'legal' }, { key: 'it', label: 'IT' }]
  expect(change('/steps/review/parts', 'changed', undefined, parts)).toMatchObject({
    title: 'Parts of Review',
    before: ['No parts'],
    after: ['Legal', 'IT'],
  })
})
