import { expect, test } from 'vitest'
import type { InboxRequest } from '../../client/client.js'
import {
  dueGroupOf,
  followingOf,
  groupInbox,
  type InboxRow,
  sortInbox,
  withoutLeft,
} from './inbox.js'

// VT-1, AS-2, AS-5: which tab a request stands under, and in which group.

const at = (text: string): number => new Date(text).getTime()

function row(id: string, more: Partial<InboxRequest> = {}): InboxRequest {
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
    allowedOutcomes: [],
    canClaim: false,
    needsAnswers: false,
    ...more,
  }
}

test('VT-1 AS-2 everything that waits on the reader is assigned to them, in parts', () => {
  const free = { canClaim: true }
  const rows = sortInbox(
    'diane',
    [
      row('only-me', free),
      row('pool', { ...free, assigneeCount: 4 }),
      row('taken', { assigneeCount: 4 }),
      row('back', {
        starter: { id: 'diane', displayName: 'Diane' },
        steps: [{ key: 'approval', state: 'sent-back' }],
      }),
      row('draft-back', {
        state: 'draft',
        revisions: 1,
        starter: { id: 'diane', displayName: 'Diane' },
      }),
    ],
    [row('back'), row('with-finance'), row('draft', { state: 'draft' })]
  )
  const ids = Object.fromEntries(
    Object.entries(rows).map(([tab, list]) => [tab, list.map((one) => one.id)])
  )
  expect(ids).toEqual({
    assigned: ['only-me', 'pool', 'taken', 'back', 'draft-back'],
    unclaimed: ['pool'],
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
  ].map((one): InboxRow => ({ ...one, part: 'mine' }))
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

test('VT-1 A4 a request that the reader decided leaves the list and the counts together', () => {
  const back = { starter: { id: 'diane', displayName: 'Diane' }, state: 'draft', revisions: 1 }
  const rows = sortInbox(
    'diane',
    [row('one', { stepSince: 5 }), row('two', { stepSince: 6 }), row('back', back)],
    []
  )
  const inbox = { rows, total: 240, returned: 1, more: true }
  const after = withoutLeft(inbox, new Map([['one', 'approval 5']]))
  expect(after.rows.assigned.map(({ id }) => id)).toEqual(['two', 'back'])
  expect(after).toMatchObject({ total: 239, returned: 1 })
  expect(withoutLeft(inbox, new Map([['back', 'approval undefined']]))).toMatchObject({
    total: 239,
    returned: 0,
  })
  // It came back later: that is another turn. And the server may be ahead already.
  expect(withoutLeft(inbox, new Map([['one', 'approval 4']]))).toBe(inbox)
  expect(withoutLeft(inbox, new Map([['gone', 'approval 5']]))).toBe(inbox)
})
