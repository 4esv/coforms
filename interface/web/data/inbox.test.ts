import { expect, test } from 'vitest'
import type { Submission } from '../../client/client.js'
import { dueGroupOf, followingOf, groupInbox, type InboxRow, sortInbox } from './inbox.js'

// VT-1, AS-2, AS-7, AS-5: which tab a request stands under, and in which group.

const at = (text: string): number => new Date(text).getTime()

function row(id: string, more: Partial<Submission> = {}): Submission {
  return {
    id,
    number: id,
    subject: id,
    flowSlug: 'purchase',
    version: 1,
    starter: { id: 'monica', displayName: 'Monica' },
    state: 'waiting',
    currentStep: 'approval',
    stepIndex: 2,
    stepCount: 3,
    steps: [{ key: 'approval', state: 'unopened' }],
    assignees: [],
    assigneeCount: 1,
    unroutable: false,
    overdue: false,
    revisions: 0,
    ...more,
  }
}

test('VT-1 a request stands under one tab, by what the reader does with it', () => {
  const rows = sortInbox(
    'diane',
    [
      row('only-me'),
      row('pool', { assigneeCount: 4 }),
      row('taken', { assigneeCount: 4 }),
      row('back', {
        starter: { id: 'diane', displayName: 'Diane' },
        steps: [{ key: 'approval', state: 'sent-back' }],
      }),
      row('decided-already', { assigneeCount: 3 }),
    ],
    [row('back'), row('with-finance')],
    new Set(['taken']),
    new Set(['only-me', 'pool', 'back']),
    [row('draft', { state: 'draft' }), row('draft-back', { state: 'draft', revisions: 1 })]
  )
  const ids = Object.fromEntries(
    Object.entries(rows).map(([tab, list]) => [tab, list.map((one) => one.id)])
  )
  expect(ids).toEqual({
    assigned: ['only-me', 'taken'],
    available: ['pool'],
    returned: ['back', 'draft-back'],
    others: ['with-finance'],
  })
})

test('VT-1 a due time is overdue, today, this week until Sunday, or later', () => {
  const thursday = at('2026-12-24T10:00')
  expect(dueGroupOf(at('2026-12-24T09:59'), thursday)).toBe('overdue')
  expect(dueGroupOf(at('2026-12-24T23:59'), thursday)).toBe('today')
  expect(dueGroupOf(at('2026-12-25T00:00'), thursday)).toBe('week')
  expect(dueGroupOf(at('2026-12-27T23:59'), thursday)).toBe('week')
  expect(dueGroupOf(at('2026-12-28T00:00'), thursday)).toBe('later')
  expect(dueGroupOf(undefined, thursday)).toBe('none')
  // On a Sunday the week is over after today; on a Monday it has just begun.
  expect(dueGroupOf(at('2026-12-28T09:00'), at('2026-12-27T10:00'))).toBe('later')
  expect(dueGroupOf(at('2027-01-03T23:00'), at('2026-12-28T10:00'))).toBe('week')
})

test('VT-1 the groups keep the order of the due times and leave empty groups out', () => {
  const now = at('2026-12-24T10:00')
  const rows = [
    row('none'),
    row('later', { dueAt: at('2027-01-04T10:00') }),
    row('late', { dueAt: at('2026-12-22T10:00'), stepSince: 2 }),
    row('later-still', { dueAt: at('2026-12-23T10:00'), stepSince: 1 }),
  ].map((one): InboxRow => ({ ...one, tab: 'assigned' }))
  expect(
    groupInbox(rows, 'due', now).map((group) => [group.key, group.rows.map((one) => one.id)])
  ).toEqual([
    ['overdue', ['late', 'later-still']],
    ['later', ['later']],
    ['none', ['none']],
  ])
  expect(groupInbox(rows, 'newest', now)[0]?.rows[0]?.id).toBe('late')
  expect(groupInbox([], 'oldest', now)).toEqual([])
})

test('VT-1 after a decision the next request follows, and at the end the one before', () => {
  expect(followingOf(['a', 'b', 'c'], 'b')).toBe('c')
  expect(followingOf(['a', 'b', 'c'], 'c')).toBe('b')
  expect(followingOf(['a'], 'a')).toBeUndefined()
  expect(followingOf(['a', 'b'], 'gone')).toBe('a')
})
